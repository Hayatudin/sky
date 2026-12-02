import { Router, Request, Response } from 'express';
import { db } from '../db';
import { quickRegistration, candidate, user, broker, passport } from '../db/schema';
import { eq, or, sql, inArray, and } from 'drizzle-orm';
import { uploadToLocal } from '../lib/upload';
import { getSession } from '../lib/auth-helper';
import { getMajorAgencyFromServerUser } from '../lib/agency-helper';
import { createId } from '@paralleldrive/cuid2';
import { getNextShelfNo } from './passports';

// ── Helper: fetch quickRegistration without lateral joins (MySQL 5.7 compatible) ──
function sanitizeNationality(nat?: string | null, country?: string | null, issuingCountry?: string | null): string {
  const cUpper = (country || '').trim().toUpperCase();
  if (cUpper.includes('ETHIOPIA') || cUpper === 'ETH') {
    return 'ETHIOPIAN';
  }
  
  const raw = (nat || '').trim();
  const hasExpPattern = /\b(?:YEARS?\s*(?:OF\s*)?EXPERIENCE|EXPERIENCE)\b/i.test(raw);
  const destCountries = ['UNITED ARAB EMIRATES', 'BAHRAIN', 'SAUDI', 'KSA', 'UAE', 'DUBAI', 'ABU DHABI', 'KUWAIT', 'QATAR', 'OMAN', 'JORDAN', 'LEBANON', 'BEIRUT', 'EXPERIENCE'];
  const isDest = destCountries.some((c) => raw.toUpperCase().includes(c));

  if (hasExpPattern || isDest) {
    return 'ETHIOPIAN';
  }

  if (!raw) {
    return 'ETHIOPIAN';
  }

  const rawUpper = raw.toUpperCase();
  if (rawUpper === 'ETH' || rawUpper.includes('ETHIOPIA')) return 'ETHIOPIAN';

  return raw;
}

async function fetchQR(id: string) {
  const [reg] = await db.select().from(quickRegistration).where(eq(quickRegistration.id, id)).limit(1);
  if (!reg) return null;
  return await enrichQR(reg);
}

async function enrichQR(reg: any) {
  let brokerData: any = null;
  let registeredByName = 'Walk-in';

  if (reg.brokerId) {
    const [b] = await db.select({ id: broker.id, name: broker.name, phone: broker.phone })
      .from(broker).where(eq(broker.id, reg.brokerId)).limit(1);
    if (b) brokerData = b;
  }

  if (reg.registeredById) {
    const [u] = await db.select({ name: user.name })
      .from(user).where(eq(user.id, reg.registeredById)).limit(1);
    if (u) registeredByName = u.name;
  }

  const parseJson = (v: any) => {
    if (Array.isArray(v)) return v;
    if (typeof v === 'string') {
      try {
        const p = JSON.parse(v);
        return Array.isArray(p) ? p : [];
      } catch {
        return [];
      }
    }
    return [];
  };

  return {
    ...reg,
    broker: brokerData,
    registeredBy: registeredByName,
    languages: parseJson(reg.languages),
    relativePhones: parseJson(reg.relativePhones),
    jobExperience: parseJson(reg.jobExperience),
  };
}

async function enrichQRMany(regs: any[]) {
  if (regs.length === 0) return [];

  // Batch fetch brokers
  const brokerIds = [...new Set(regs.map(r => r.brokerId).filter(Boolean))];
  const brokerMap = new Map<string, { id: string; name: string; phone: string | null }>();
  if (brokerIds.length > 0) {
    const brokers = await db.select({ id: broker.id, name: broker.name, phone: broker.phone })
      .from(broker).where(inArray(broker.id, brokerIds));
    brokers.forEach(b => brokerMap.set(b.id, b));
  }

  // Batch fetch users
  const userIds = [...new Set(regs.map(r => r.registeredById).filter(Boolean))];
  const userMap = new Map<string, string>();
  if (userIds.length > 0) {
    const users = await db.select({ id: user.id, name: user.name })
      .from(user).where(inArray(user.id, userIds));
    users.forEach(u => userMap.set(u.id, u.name));
  }

  const parseJson = (v: any) => {
    if (Array.isArray(v)) return v;
    if (typeof v === 'string') {
      try {
        const p = JSON.parse(v);
        return Array.isArray(p) ? p : [];
      } catch {
        return [];
      }
    }
    return [];
  };

  return regs.map(reg => ({
    ...reg,
    broker: reg.brokerId ? (brokerMap.get(reg.brokerId) || null) : null,
    registeredBy: reg.registeredById ? (userMap.get(reg.registeredById) || 'Walk-in') : 'Walk-in',
    languages: parseJson(reg.languages),
    relativePhones: parseJson(reg.relativePhones),
    jobExperience: parseJson(reg.jobExperience),
  }));
}

async function syncPassportFromQuickReg(tx: any, qr: {
  passportNumber: string;
  givenNames: string;
  surname: string;
  passportImageUrl?: string | null;
  passportType?: string | null;
  majorAgency: string;
}) {
  try {
    if (!qr.passportNumber) return;

    const cleanPassportNumber = qr.passportNumber.trim().toUpperCase();
    const cleanFullName = `${qr.givenNames || ''} ${qr.surname || ''}`.trim().toUpperCase();

    // Check if passport already exists in the Passport table within the transaction context
    const existingPassport = await tx.query.passport.findFirst({
      where: (p: any, { eq }: any) => eq(p.passportNumber, cleanPassportNumber)
    });

    if (qr.passportType === 'original') {
      if (!existingPassport) {
        // Automatically generate shelf location and register
        const shelfNo = await getNextShelfNo();
        const id = 'pp' + createId();
        await tx.insert(passport).values({
          id,
          shelfNo,
          fullName: cleanFullName,
          passportNumber: cleanPassportNumber,
          passportImageUrl: qr.passportImageUrl || null,
          status: 'Available',
          majorAgency: qr.majorAgency,
        });
        console.log(`[PASSPORT-SYNC] Automatically registered original passport under shelf ${shelfNo}`);
      } else {
        // Update details if it exists
        await tx.update(passport)
          .set({
            fullName: cleanFullName,
            passportImageUrl: qr.passportImageUrl || null,
            majorAgency: qr.majorAgency,
          })
          .where(eq(passport.id, existingPassport.id));
      }
    } else {
      // If it is NOT original, remove from Available list if exists
      if (existingPassport) {
        await tx.delete(passport).where(eq(passport.id, existingPassport.id));
        console.log(`[PASSPORT-SYNC] Removed passport ${cleanPassportNumber} from Available list because passportType is ${qr.passportType}`);
      }
    }
  } catch (err) {
    console.error('[PASSPORT-SYNC] Error during passport synchronization:', err);
    throw err; // Re-throw to allow transaction rollback
  }
}

const router = Router();

// GET /api/quick-registrations/generate-client
router.get('/generate-client', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/plain');
  res.write('Starting Prisma Client regeneration on server...\n\n');
  res.write('ℹ️ Note: COOLSTAFF is now migrated to Drizzle ORM. Drizzle is a runtime-only library and does not require an npx build-generator step!\n\n');
  res.write('✅ Drizzle schema is active and direct database mapping is running successfully.\n');
  res.end();
});

// GET /api/quick-registrations
router.get('/', async (req: Request, res: Response) => {
  try {
    const session = await getSession(req);
    const userAgency = getMajorAgencyFromServerUser(session?.user);

    const regs = await db.select().from(quickRegistration)
      .where(eq(quickRegistration.majorAgency, userAgency))
      .orderBy(sql`${quickRegistration.createdAt} DESC`);
    const mapped = await enrichQRMany(regs);
    res.json(mapped);
  } catch (error) {
    console.error('Failed to fetch quick registrations:', error);
    res.status(500).json({ error: 'Failed to fetch quick registrations' });
  }
});

// POST /api/quick-registrations
router.post('/', async (req: Request, res: Response) => {
  try {
    const body = req.body;

    if (!body.passportNumber) {
      return res.status(400).json({ error: 'Passport number is required' });
    }

    const passportUpper = body.passportNumber.trim().toUpperCase();

    // Resolve logged in user from session to populate registeredById and agency
    let registeredById = body.registeredById || null;
    let userAgency = 'Sky';
    try {
      const session = await getSession(req);
      if (session?.user?.id) {
        registeredById = session.user.id;
        userAgency = getMajorAgencyFromServerUser(session?.user);
        console.log('[DEBUG] Resolved registeredById from server session in quick-reg:', registeredById, 'Agency:', userAgency);
      }
    } catch (sessionError) {
      console.error('[DEBUG] Failed to get session in POST quick-reg route:', sessionError);
    }

    // Check for duplicates in Passport table (Available Passports), QuickRegistration, or Candidate for the user's agency
    const existingPassportInTable = await db.query.passport.findFirst({
      where: (p, { eq, and }) => and(
        eq(sql`upper(${p.passportNumber})`, passportUpper),
        eq(p.majorAgency, userAgency)
      )
    });

    const existingQr = await db.query.quickRegistration.findFirst({
      where: (qr, { eq, and }) => and(
        eq(sql`upper(${qr.passportNumber})`, passportUpper),
        eq(qr.majorAgency, userAgency)
      )
    });

    const existingCandidate = await db.query.candidate.findFirst({
      where: (c, { eq, and }) => and(
        eq(sql`upper(${c.passportNumber})`, passportUpper),
        eq(c.majorAgency, userAgency)
      )
    });

    if (existingPassportInTable || existingQr || existingCandidate) {
      return res.status(400).json({ error: 'The passport already exists.' });
    }

    const [
      passportImageUrl,
      cocDocumentUrl,
      candidateIdImageUrl,
      relativeIdImageUrl,
      videoUrl
    ] = await Promise.all([
      uploadToLocal(body.passportImageUrl, 'passports'),
      uploadToLocal(body.cocDocumentUrl, 'coc'),
      uploadToLocal(body.candidateIdImageUrl, 'candidate-id'),
      uploadToLocal(body.relativeIdImageUrl, 'relative-id'),
      uploadToLocal(body.videoUrl, 'videos'),
    ]);

    const generatedId = createId();
    let registration: any = null;

    await db.transaction(async (tx) => {
      await tx.insert(quickRegistration).values({
        id: generatedId,
        passportNumber: body.passportNumber || '',
        surname: body.surname || '',
        givenNames: body.givenNames || '',
        dateOfBirth: body.dateOfBirth || null,
        gender: body.gender || null,
        nationality: sanitizeNationality(body.nationality, body.country, body.issuingCountry),
        dateOfExpiry: body.dateOfExpiry || null,
        issuingCountry: body.issuingCountry || null,
        placeOfBirth: body.placeOfBirth || null,
        educationLevel: body.educationLevel || null,
        jobExperience: body.jobExperience || null,
        maritalStatus: body.maritalStatus || null,
        numberOfChildren: parseInt(body.numberOfChildren) || 0,
        passportImageUrl,
        religion: body.religion || null,
        phone: body.phone ? String(body.phone).trim() : null,
        brokerId: body.brokerId || null,
        cocDocumentUrl: cocDocumentUrl || null,
        labourId: body.labourId || null,
        candidateIdImageUrl: candidateIdImageUrl || null,
        relativeIdImageUrl: relativeIdImageUrl || null,
        relativePhones: body.relativePhones || null,
        videoUrl: videoUrl || null,
        majorAgency: userAgency,
        passportType: body.passportType || 'original',
        languages: body.languages || null,
        allowVideo: body.allowVideo ? true : false,
        registeredById
      });

      // Save broker phone if provided and the broker does not already have one
      if (body.brokerId && typeof body.brokerPhone === 'string' && body.brokerPhone.trim()) {
        const cleanBrokerPhone = body.brokerPhone.trim();
        const existingBroker = await tx.query.broker.findFirst({
          where: eq(broker.id, body.brokerId)
        });
        if (existingBroker && (!existingBroker.phone || !existingBroker.phone.trim())) {
          await tx.update(broker)
            .set({ phone: cleanBrokerPhone })
            .where(eq(broker.id, body.brokerId));
        }
      }

      const txReg = await tx.select().from(quickRegistration)
        .where(eq(quickRegistration.id, generatedId)).limit(1);

      if (!txReg[0]) {
        throw new Error('Failed to retrieve quick registration after insert inside transaction');
      }

      registration = txReg[0];

      // Sync to Available Passport table
      await syncPassportFromQuickReg(tx, {
        passportNumber: registration.passportNumber,
        givenNames: registration.givenNames,
        surname: registration.surname,
        passportImageUrl: registration.passportImageUrl,
        passportType: registration.passportType,
        majorAgency: userAgency,
      });
    });

    const enriched = await enrichQR(registration);
    res.status(201).json(enriched);
  } catch (error: any) {
    console.error('Error creating quick registration:', error);
    const dbErr = error.cause?.message || error.message || String(error);
    res.status(500).json({ error: `Database Error: ${dbErr}` });
  }
});

// PUT /api/quick-registrations/:id
router.put('/:id', async (req: Request, res: Response) => {
  try {
    const session = await getSession(req);
    const userAgency = getMajorAgencyFromServerUser(session?.user);
    const { id } = req.params;
    const body = req.body;

    const existing = await db.query.quickRegistration.findFirst({
      where: eq(quickRegistration.id, id)
    });
    if (!existing || existing.majorAgency !== userAgency) {
      return res.status(404).json({ error: 'Quick registration not found' });
    }

    const [
      passportImageUrl,
      cocDocumentUrl,
      candidateIdImageUrl,
      relativeIdImageUrl,
      videoUrl,
      musanedHoldImageUrl
    ] = await Promise.all([
      body.passportImageUrl !== undefined ? uploadToLocal(body.passportImageUrl, 'passports') : undefined,
      body.cocDocumentUrl !== undefined ? uploadToLocal(body.cocDocumentUrl, 'coc') : undefined,
      body.candidateIdImageUrl !== undefined ? uploadToLocal(body.candidateIdImageUrl, 'candidate-id') : undefined,
      body.relativeIdImageUrl !== undefined ? uploadToLocal(body.relativeIdImageUrl, 'relative-id') : undefined,
      body.videoUrl !== undefined ? uploadToLocal(body.videoUrl, 'videos') : undefined,
      body.musanedHoldImageUrl ? uploadToLocal(body.musanedHoldImageUrl, 'musaned-hold') : (body.musanedHoldImageUrl === null || body.musanedHoldImageUrl === '' ? null : undefined),
    ]);

    const updateData: any = {};
    if (body.passportNumber !== undefined) updateData.passportNumber = body.passportNumber;
    if (body.surname !== undefined) updateData.surname = body.surname;
    if (body.givenNames !== undefined) updateData.givenNames = body.givenNames;
    if (body.dateOfBirth !== undefined) updateData.dateOfBirth = body.dateOfBirth;
    if (body.gender !== undefined) updateData.gender = body.gender;
    if (body.nationality !== undefined) updateData.nationality = sanitizeNationality(body.nationality, body.country, body.issuingCountry);
    if (body.dateOfExpiry !== undefined) updateData.dateOfExpiry = body.dateOfExpiry;
    if (body.issuingCountry !== undefined) updateData.issuingCountry = body.issuingCountry;
    if (body.placeOfBirth !== undefined) updateData.placeOfBirth = body.placeOfBirth;
    if (body.educationLevel !== undefined) updateData.educationLevel = body.educationLevel;
    if (body.jobExperience !== undefined) updateData.jobExperience = body.jobExperience;
    if (body.maritalStatus !== undefined) updateData.maritalStatus = body.maritalStatus;
    if (body.numberOfChildren !== undefined) updateData.numberOfChildren = parseInt(body.numberOfChildren) || 0;
    if (passportImageUrl !== undefined) updateData.passportImageUrl = passportImageUrl;
    if (body.religion !== undefined) updateData.religion = body.religion;
    if (body.phone !== undefined) updateData.phone = body.phone ? String(body.phone).trim() : null;
    if (body.brokerId !== undefined) updateData.brokerId = body.brokerId || null;
    
    if (cocDocumentUrl !== undefined) updateData.cocDocumentUrl = cocDocumentUrl;
    if (body.labourId !== undefined) updateData.labourId = body.labourId;
    if (candidateIdImageUrl !== undefined) updateData.candidateIdImageUrl = candidateIdImageUrl;
    if (relativeIdImageUrl !== undefined) updateData.relativeIdImageUrl = relativeIdImageUrl;
    if (body.relativePhones !== undefined) updateData.relativePhones = body.relativePhones || null;
    if (videoUrl !== undefined) updateData.videoUrl = videoUrl;
    updateData.agency = userAgency; // force agency to remain correct
    if (body.passportType !== undefined) updateData.passportType = body.passportType || 'original';
    if (body.languages !== undefined) updateData.languages = body.languages || null;
    if (body.allowVideo !== undefined) updateData.allowVideo = body.allowVideo ? true : false;

    if (body.verificationStatus !== undefined) {
      updateData.verificationStatus = body.verificationStatus;
      if (body.verificationStatus === 'promoted') {
        updateData.musanedHoldImageUrl = null;
      }
    }
    if (musanedHoldImageUrl !== undefined) {
      updateData.musanedHoldImageUrl = musanedHoldImageUrl;
    }

    let updated: any = null;

    await db.transaction(async (tx) => {
      await tx.update(quickRegistration)
        .set(updateData)
        .where(eq(quickRegistration.id, id));

      const targetBrokerId = body.brokerId !== undefined ? body.brokerId : existing.brokerId;
      if (targetBrokerId && typeof body.brokerPhone === 'string' && body.brokerPhone.trim()) {
        const cleanBrokerPhone = body.brokerPhone.trim();
        const existingBroker = await tx.query.broker.findFirst({
          where: eq(broker.id, targetBrokerId)
        });
        if (existingBroker && (!existingBroker.phone || !existingBroker.phone.trim())) {
          await tx.update(broker)
            .set({ phone: cleanBrokerPhone })
            .where(eq(broker.id, targetBrokerId));
        }
      }

      const txUpdated = await tx.select().from(quickRegistration)
        .where(eq(quickRegistration.id, id)).limit(1);

      if (txUpdated[0]) {
        await syncPassportFromQuickReg(tx, {
          passportNumber: txUpdated[0].passportNumber,
          givenNames: txUpdated[0].givenNames,
          surname: txUpdated[0].surname,
          passportImageUrl: txUpdated[0].passportImageUrl,
          passportType: txUpdated[0].passportType,
          majorAgency: userAgency,
        });
        updated = txUpdated[0];
      }
    });

    const enrichedUpdated = updated ? await enrichQR(updated) : null;
    res.json(enrichedUpdated);
  } catch (error: any) {
    console.error('Error updating quick registration:', error);
    const dbErr = error.cause?.message || error.message || String(error);
    res.status(500).json({ error: `Database Error: ${dbErr}` });
  }
});

// GET /api/quick-registrations/by-passport/:passportNumber
router.get('/by-passport/:passportNumber', async (req: Request, res: Response) => {
  try {
    const session = await getSession(req);
    const userAgency = getMajorAgencyFromServerUser(session?.user);
    const { passportNumber } = req.params;
    const passportUpper = passportNumber.trim().toUpperCase();

    const [reg] = await db.select().from(quickRegistration)
      .where(
        and(
          eq(sql`upper(${quickRegistration.passportNumber})`, passportUpper),
          eq(quickRegistration.majorAgency, userAgency)
        )
      ).limit(1);

    if (!reg) return res.status(404).json({ error: 'Not found' });

    res.json(await enrichQR(reg));
  } catch (error) {
    console.error('Failed to fetch quick registration by passport:', error);
    res.status(500).json({ error: 'Failed to fetch quick registration by passport' });
  }
});

// GET /api/quick-registrations/:id
router.get('/:id', async (req: Request, res: Response) => {
  try {
    const session = await getSession(req);
    const userAgency = getMajorAgencyFromServerUser(session?.user);
    const { id } = req.params;
    const reg = await fetchQR(id);
    if (!reg || reg.majorAgency !== userAgency) return res.status(404).json({ error: 'Not found' });
    res.json(reg);
  } catch (error) {
    console.error('Failed to fetch quick registration:', error);
    res.status(500).json({ error: 'Failed to fetch quick registration' });
  }
});

// DELETE /api/quick-registrations/:id
router.delete('/:id', async (req: Request, res: Response) => {
  try {
    const session = await getSession(req);
    const userAgency = getMajorAgencyFromServerUser(session?.user);
    const { id } = req.params;
    
    const existing = await db.query.quickRegistration.findFirst({
      where: eq(quickRegistration.id, id)
    });
    if (!existing || existing.majorAgency !== userAgency) {
      return res.status(404).json({ error: 'Registration not found' });
    }

    await db.transaction(async (tx) => {
      if (existing.passportNumber) {
        const cleanPassport = existing.passportNumber.trim().toUpperCase();
        await tx.delete(passport).where(
          and(
            eq(passport.passportNumber, cleanPassport),
            eq(passport.majorAgency, userAgency)
          )
        );
        console.log(`[PASSPORT-SYNC] Automatically deleted passport ${cleanPassport} because quick registration was deleted`);
      }

      await tx.delete(quickRegistration).where(eq(quickRegistration.id, id));
    });
    
    res.json({ success: true, message: 'Deleted successfully' });
  } catch (error: any) {
    console.error('Failed to delete quick registration:', error);
    res.status(500).json({ error: error.message || 'Failed to delete registration' });
  }
});

export default router;
