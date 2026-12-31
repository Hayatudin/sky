import { Router, Request, Response } from 'express';
import { db } from '../db';
import { candidate, broker, generatedCV, invoice, notification, quickRegistration, user } from '../db/schema';
import { eq, inArray, and, or, like, sql, not, isNotNull } from 'drizzle-orm';
import { uploadToLocal } from '../lib/upload';
import { getSession } from '../lib/auth-helper';
import { encryptPath, sanitizeIncomingPath } from '../lib/crypto';
import { getMajorAgencyFromServerUser } from '../lib/agency-helper';
import { getEntryVideoMap } from '../lib/video-helper';
import { createId } from '@paralleldrive/cuid2';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';

const candidateBodySchema = z.object({
  passportData: z.object({
    passportNumber: z.string().optional().nullable(),
    surname: z.string().optional().nullable(),
    givenNames: z.string().optional().nullable(),
  }).partial().passthrough(),
  personalInfo: z.object({
    phone: z.string().optional().nullable(),
    job: z.string().optional().nullable(),
  }).partial().passthrough(),
  isRequested: z.boolean().optional().nullable(),
  visaSelected: z.boolean().optional().nullable(),
  status: z.string().optional().nullable(),
  agencyStatus: z.string().optional().nullable(),
  visaOrContractNumber: z.string().optional().nullable(),
  visaDate: z.string().optional().nullable(),
  agency: z.string().optional().nullable(),
  office: z.string().optional().nullable(),
  brokerPhone: z.string().optional().nullable(),
  isCalling: z.boolean().optional().nullable(),
  allowVideo: z.boolean().optional().nullable(),
  sponsorName: z.string().optional().nullable(),
  destination: z.string().optional().nullable(),
  applicationNumber: z.string().optional().nullable(),
  price: z.string().optional().nullable(),
  quickRegistrationId: z.string().optional().nullable(),
}).partial().passthrough();

function parseDateInput(raw: any): Date | null {
  if (!raw) return null;
  if (raw instanceof Date) return isNaN(raw.getTime()) ? null : raw;
  const str = String(raw).trim();
  if (!str) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return new Date(`${str}T12:00:00.000Z`);
  }
  const d = new Date(str);
  return isNaN(d.getTime()) ? null : d;
}

const router = Router();

function normalizeOfficeOrAgency(val?: string | null): string | null {
  if (!val || typeof val !== 'string') return null;
  const clean = val.trim().replace(/^tmpl-/i, '').toLowerCase();
  if (!clean || clean === 'daera' || clean === 'daira') return null;
  if (clean === 'north gate' || clean === 'north-gate') return 'northgate';
  if (clean === 'daeyman alawael' || clean === 'daeyman-alawael') return 'daeyman';
  if (clean === 'ku2' || clean === 'ku-2' || clean === 'khuzam alhuwaizi' || clean === 'khuzam-alhuwaizi') return 'khuzam';
  if (clean === 'al waseet' || clean === 'al-waseet' || clean === 'alwasit' || clean === 'al wasit' || clean === 'al-wasit' || clean === 'alwaseet almutamed') return 'alwaseet';
  return clean;
}

function getSafeAgencyDisplay(rawAgency?: string | null, majorAgency?: string | null): string {
  if (rawAgency && !['daera', 'daira'].includes(rawAgency.trim().toLowerCase())) {
    return rawAgency;
  }
  return majorAgency || 'Sky';
}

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

router.get('/test-status', async (req: Request, res: Response) => {
  try {
    const columns = await db.execute(sql`DESCRIBE \`Candidate\``);
    res.json({
      status: 'online',
      dbColumns: columns
    });
  } catch (err: any) {
    res.json({
      status: 'error',
      message: err.message || String(err)
    });
  }
});

async function getBrokerLockMap(): Promise<Record<string, boolean>> {
  try {
    const rows = await db.select({ id: broker.id, isLocked: broker.isLocked }).from(broker);
    const map: Record<string, boolean> = {};
    for (const row of rows) {
      map[row.id] = row.isLocked;
    }
    return map;
  } catch (e) {
    console.warn('[CANDIDATES] Could not fetch isLocked column:', e);
    return {};
  }
}

// GET /api/candidates
router.get('/', async (req: Request, res: Response) => {
  try {
    const session = await getSession(req);
    const role = (session?.user as any)?.role;
    const isSuperAdmin = role === 'super_admin';

    // Fetch all brokers and their lock status in a single query (with safe fallback)
    const brokerMap = new Map<string, any>();
    try {
      const dbBrokers = await db.select({ id: broker.id, name: broker.name, isLocked: broker.isLocked }).from(broker);
      for (const b of dbBrokers) {
        brokerMap.set(b.id, {
          id: b.id,
          name: b.name,
          isLocked: b.isLocked ?? false
        });
      }
    } catch (err) {
      try {
        const dbBrokers = await db.select({ id: broker.id, name: broker.name }).from(broker);
        for (const b of dbBrokers) {
          brokerMap.set(b.id, {
            id: b.id,
            name: b.name,
            isLocked: false
          });
        }
      } catch (fallbackErr) {
        console.warn('Could not fetch brokers for candidates mapping:', fallbackErr);
      }
    }

    const userAgency = getMajorAgencyFromServerUser(session?.user);

    const dbCandidates = await db.select().from(candidate)
      .where(eq(candidate.majorAgency, userAgency))
      .orderBy(sql`${candidate.registeredAt} DESC`);

    // Batch fetch generatedCVs
    const allCandidateIds = dbCandidates.map(c => c.id);
    const allCVs = allCandidateIds.length > 0
      ? await db.select({ id: generatedCV.id, templateId: generatedCV.templateId, candidateId: generatedCV.candidateId, createdAt: generatedCV.createdAt })
          .from(generatedCV).where(inArray(generatedCV.candidateId, allCandidateIds))
      : [];
    const cvsMap = new Map<string, any[]>();
    for (const cv of allCVs) {
      if (!cvsMap.has(cv.candidateId)) cvsMap.set(cv.candidateId, []);
      cvsMap.get(cv.candidateId)!.push(cv);
    }

    // Batch fetch invoices
    const allInvoices = allCandidateIds.length > 0
      ? await db.select({ candidateId: invoice.candidateId, isDelivered: invoice.isDelivered })
          .from(invoice).where(inArray(invoice.candidateId, allCandidateIds))
      : [];
    const invoicesMap = new Map<string, any[]>();
    for (const inv of allInvoices) {
      if (!invoicesMap.has(inv.candidateId)) invoicesMap.set(inv.candidateId, []);
      invoicesMap.get(inv.candidateId)!.push(inv);
    }

    const userList = await db.select({ id: user.id, name: user.name }).from(user);
    const userMap = new Map<string, string>();
    userList.forEach(u => userMap.set(u.id, u.name));
    const entryVideoMap = await getEntryVideoMap(dbCandidates.map((c: any) => c.passportNumber));

    const candidates = dbCandidates.map((c: any) => {
      const formatDate = (date: Date | null | undefined) => {
        if (!date) return '';
        const d = new Date(date);
        return isNaN(d.getTime()) ? '' : d.toISOString().split('T')[0];
      };

      const registeredByName = c.registeredById ? (userMap.get(c.registeredById) || 'Admin') : 'Admin';
      const candidateCVs = (cvsMap.get(c.id) || []).sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      const candidateInvoices = invoicesMap.get(c.id) || [];

      return {
        id: c.id,
        shelfId: c.shelfId,
        cvDeadline: formatDate(c.cvDeadline),
        passportData: {
          passportNumber: c.passportNumber,
          surname: c.surname,
          givenNames: c.givenNames,
          dateOfBirth: formatDate(c.dateOfBirth),
          gender: c.gender,
          nationality: c.nationality,
          issuingCountry: c.issuingCountry,
          dateOfIssue: formatDate(c.dateOfIssue),
          dateOfExpiry: formatDate(c.dateOfExpiry),
          placeOfBirth: c.placeOfBirth,
        },
        personalInfo: {
          idNumber: c.idNumber || c.passportNumber,
          job: c.job || '',
          maritalStatus: c.maritalStatus,
          numberOfChildren: c.numberOfChildren,
          religion: c.religion,
          bloodType: c.bloodType,
          height: c.height,
          weight: c.weight,
          phone: c.phone,
          email: c.email,
          address: c.address,
          city: c.city,
          state: c.state,
          country: c.country,
          educationLevel: c.educationLevel,
          languages: Array.isArray(c.languages) ? c.languages : (typeof c.languages === 'string' ? (() => { try { const p = JSON.parse(c.languages as string); return Array.isArray(p) ? p : []; } catch { return []; } })() : []),
          workExperience: Array.isArray(c.workExperience) ? c.workExperience : (typeof c.workExperience === 'string' ? (() => { try { const p = JSON.parse(c.workExperience as string); return Array.isArray(p) ? p : []; } catch { return []; } })() : []),
          skills: Array.isArray(c.skills) ? c.skills : (typeof c.skills === 'string' ? (() => { try { const p = JSON.parse(c.skills as string); return Array.isArray(p) ? p : []; } catch { return []; } })() : []),
          medicalStatus: c.medicalStatus,
          biometricStatus: c.biometricStatus,
          medicalDate: formatDate(c.medicalDate),
          biometricDate: formatDate(c.biometricDate),
          knownConditions: c.knownConditions,
          emergencyContactName: c.emergencyContactName,
          emergencyContactRelation: c.emergencyContactRelation,
          emergencyContactPhone: c.emergencyContactPhone,
          emergencyContactAddress: c.emergencyContactAddress,
          additionalPhones: Array.isArray(c.additionalPhones) ? c.additionalPhones : (typeof c.additionalPhones === 'string' ? (() => { try { const p = JSON.parse(c.additionalPhones as string); return Array.isArray(p) ? p : []; } catch { return []; } })() : []),
          brokerId: c.brokerId || '',
          cocDocumentUrl: encryptPath(c.cocDocumentUrl),
          medicalDocumentUrl: encryptPath(c.medicalDocumentUrl),
          candidateIdImageUrl: encryptPath(c.candidateIdImageUrl),
          relativeIdImageUrl: encryptPath(c.relativeIdImageUrl),
          labourId: c.labourId || '',
          salary: c.salary || '1000SR',
        },
        brokerId: c.brokerId,
        brokerPhone: c.brokerPhone || null,
        broker: c.brokerId ? (brokerMap.get(c.brokerId) || null) : null,
        passportImageUrl: encryptPath(c.passportImageUrl),
        facePhotoUrl: encryptPath(c.facePhotoUrl),
        fullBodyPhotoUrl: encryptPath(c.fullBodyPhotoUrl),
        cocDocumentUrl: encryptPath(c.cocDocumentUrl),
        medicalDocumentUrl: encryptPath(c.medicalDocumentUrl),
        candidateIdImageUrl: encryptPath(c.candidateIdImageUrl),
        relativeIdImageUrl: encryptPath(c.relativeIdImageUrl),
        labourId: c.labourId || '',
        isRequested: c.isRequested || false,
        visaOrContractNumber: c.visaOrContractNumber || null,
        isFlagged: c.isFlagged || false,
        isLocked: c.isLocked ?? false,
        cvDownloaded: c.cvDownloaded ?? false,
        videoUrl: encryptPath(c.videoUrl),
        Youtube_URL: c.videoUrl, // Maps to Youtube_URL in schema.ts
        quickVideoUrl: encryptPath(
          c.quickVideoUrl ??
          (c.passportNumber ? entryVideoMap.get(c.passportNumber.trim().toUpperCase()) : null)
        ) || null,
        deployedDate: c.deployedDate ? c.deployedDate.toISOString() : null,
        registeredAt: c.registeredAt instanceof Date ? c.registeredAt.toISOString() : c.registeredAt,
        status: c.status,
        processStatus: c.processStatus || 'Pending',
        visaSelected: c.visaSelected,
        visaDate: c.visaDate ? c.visaDate.toISOString() : null,
        salary: c.salary || '1000SR',
        price: isSuperAdmin ? (c.price ?? null) : null,
        generatedCVs: candidateCVs.map((cv: any) => ({ id: cv.id, templateId: cv.templateId })) || [],
        latestCVTemplate: candidateCVs[0]?.templateId || null,
        registeredBy: registeredByName,
        hasInvoice: candidateInvoices.length > 0,
        isInvoiceDelivered: candidateInvoices.some((i: any) => i.isDelivered) || false,
        agency: getSafeAgencyDisplay(c.agency, c.majorAgency),
        allowVideo: c.allowVideo ?? false,
      };
    });

    const includeCalling = req.query.includeCalling !== 'false';
    const includeArrived = req.query.includeArrived === 'true';
    const filteredCandidatesList = candidates.filter((c: any) => {
      const brokerName = (c.broker?.name || c.personalInfo?.brokerId || c.brokerId || '').toLowerCase().trim();
      if (!includeCalling && (brokerName === 'calling' || brokerName === 'calling-broker')) return false;
      if (!includeArrived && c.processStatus === 'Arrived') return false;
      return true;
    });

    res.json(filteredCandidatesList);
  } catch (error: any) {
    console.error('Failed to fetch candidates:', error);
    const sqlError = error?.sqlMessage || error?.cause?.sqlMessage || error?.cause?.message;
    const finalMessage = sqlError ? `${error.message} (Database Error: ${sqlError})` : error?.message || String(error);
    res.status(500).json({ 
      error: 'Failed to fetch candidates', 
      message: finalMessage
    });
  }
});

// POST /api/candidates/promote-from-quick
router.post('/promote-from-quick', async (req: Request, res: Response) => {
  try {
    const session = await getSession(req);
    const userAgency = getMajorAgencyFromServerUser(session?.user);
    const { quickRegistrationId } = req.body;
    if (!quickRegistrationId) {
      return res.status(400).json({ error: 'quickRegistrationId is required' });
    }

    const qr = await db.query.quickRegistration.findFirst({
      where: and(
        eq(quickRegistration.id, quickRegistrationId),
        eq(quickRegistration.majorAgency, userAgency)
      )
    });
    if (!qr) {
      return res.status(404).json({ error: 'Quick registration not found' });
    }

    const passportUpper = (qr.passportNumber || '').trim().toUpperCase();
    const targetCandidate = await db.query.candidate.findFirst({
      where: (c, { eq, and }) => and(
        eq(sql`upper(${c.passportNumber})`, passportUpper),
        eq(c.majorAgency, userAgency)
      )
    });

    if (!targetCandidate) {
      return res.status(404).json({ error: `No candidate found with passport number ${qr.passportNumber}. Please complete full registration first.` });
    }

    const parseJson = (v: any) => {
      if (!v) return null;
      if (typeof v === 'string') {
        try {
          return JSON.parse(v);
        } catch {
          return v;
        }
      }
      return v;
    };

    const updateData: any = {
      allowVideo: qr.allowVideo
    };

    if (qr.cocDocumentUrl) updateData.cocDocumentUrl = qr.cocDocumentUrl;
    if (qr.labourId) updateData.labourId = qr.labourId;
    if (qr.candidateIdImageUrl) updateData.candidateIdImageUrl = qr.candidateIdImageUrl;
    if (qr.relativeIdImageUrl) updateData.relativeIdImageUrl = qr.relativeIdImageUrl;
    if (qr.languages) updateData.languages = parseJson(qr.languages);
    if (qr.jobExperience) {
      const parsedExp = parseJson(qr.jobExperience);
      updateData.workExperience = parsedExp;
      const isExp = Array.isArray(parsedExp) && parsedExp.some((e: any) => e.experienceStatus === 'Have experience' || e.country || (e.yearsOfExperience && e.yearsOfExperience !== '0'));
      if (isExp) {
        updateData.salary = '1200SR';
      }
    }
    if (qr.religion) updateData.religion = qr.religion;
    if (qr.phone && !targetCandidate.phone) updateData.phone = qr.phone;
    if (qr.maritalStatus) updateData.maritalStatus = qr.maritalStatus;
    if (qr.numberOfChildren !== undefined && qr.numberOfChildren !== null) updateData.numberOfChildren = qr.numberOfChildren;
    if (qr.educationLevel) updateData.educationLevel = qr.educationLevel;
    if (qr.brokerId) updateData.brokerId = qr.brokerId;
    
    let hasRemoteVideo = false;
    if (qr.videoUrl) {
      if (qr.videoUrl.startsWith('http')) {
        updateData.videoUrl = qr.videoUrl;
        hasRemoteVideo = true;
      } else {
        updateData.quickVideoUrl = qr.videoUrl;
      }
    }

    if (qr.agency) {
      updateData.agency = qr.agency;
    }
    if (qr.majorAgency) {
      updateData.majorAgency = qr.majorAgency;
    }

    updateData.nationality = sanitizeNationality(updateData.nationality || qr.nationality, updateData.country, qr.issuingCountry);

    await db.update(candidate)
      .set(updateData)
      .where(eq(candidate.id, targetCandidate.id));

    // Mark QR as promoted
    await db.update(quickRegistration)
      .set({
        promotedAt: new Date(),
        promotedCandidateId: targetCandidate.id,
        verificationStatus: 'promoted'
      })
      .where(eq(quickRegistration.id, quickRegistrationId));

    res.json({
      success: true,
      candidateId: targetCandidate.id,
      message: `Documents successfully pushed to candidate ${targetCandidate.passportNumber}`,
    });
  } catch (error: any) {
    console.error('Failed to promote quick registration:', error);
    res.status(500).json({ error: error?.message || 'Failed to promote quick registration' });
  }
});

// POST /api/candidates
router.post('/', async (req: Request, res: Response) => {
  try {
    const parseResult = candidateBodySchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({ error: 'Invalid candidate registration data structure', details: parseResult.error.format() });
    }
    const body = parseResult.data as any;

    // Resolve logged in user from session to populate registeredById
    let registeredById = body.registeredById || null;
    console.log('[DEBUG] POST /candidates - body.registeredById:', body.registeredById);

    let userAgency = 'Sky';
    try {
      const session = await getSession(req);
      if (session?.user?.id) {
        registeredById = session.user.id;
        userAgency = getMajorAgencyFromServerUser(session?.user);
        console.log('[DEBUG] Resolved registeredById from server session:', registeredById, 'User Name:', session.user.name, 'Agency:', userAgency);
      }
    } catch (sessionError) {
      console.error('[DEBUG] Failed to get session in POST candidate route:', sessionError);
    }

    const [
      passportImageUrl,
      facePhotoUrl,
      fullBodyPhotoUrl,
      cocDocumentUrl,
      medicalDocumentUrl,
      candidateIdImageUrl,
      relativeIdImageUrl,
      videoUrl
    ] = await Promise.all([
      uploadToLocal(body.passportImageUrl, 'passports'),
      uploadToLocal(body.facePhotoUrl, 'faces'),
      uploadToLocal(body.fullBodyPhotoUrl, 'fullbody'),
      uploadToLocal(body.personalInfo.cocDocumentUrl, 'coc'),
      uploadToLocal(body.personalInfo.medicalDocumentUrl, 'medical'),
      uploadToLocal(body.personalInfo.candidateIdImageUrl, 'candidate-id'),
      uploadToLocal(body.personalInfo.relativeIdImageUrl, 'relative-id'),
      uploadToLocal(body.videoUrl, 'videos')
    ]);

    const counterFilePath = path.join(process.cwd(), 'shelf_counter.json');
    let currentCounter = 0;

    if (fs.existsSync(counterFilePath)) {
      try {
        const fileData = fs.readFileSync(counterFilePath, 'utf8');
        const parsed = JSON.parse(fileData);
        if (typeof parsed.counter === 'number') {
          currentCounter = parsed.counter;
        }
      } catch (e) {
        console.error("Error reading shelf_counter.json:", e);
      }
    }

    if (currentCounter === 0) {
      const lastCand = await db.query.candidate.findFirst({
        where: isNotNull(candidate.shelfId),
        orderBy: (c, { desc }) => [desc(c.shelfId)]
      });
      if (lastCand && lastCand.shelfId) {
        const parsed = parseInt(lastCand.shelfId, 10);
        if (!isNaN(parsed)) {
          currentCounter = parsed;
        }
      }
    }

    const nextNum = currentCounter + 1;

    try {
      fs.writeFileSync(counterFilePath, JSON.stringify({ counter: nextNum }), 'utf8');
    } catch (e) {
      console.error("Error writing shelf_counter.json:", e);
    }

    const nextShelfId = body.shelfId || String(nextNum).padStart(3, '0');



    let finalBrokerId = body.personalInfo?.brokerId;
    if (body.personalInfo?.brokerId === 'calling-broker' || body.isCalling) {
      try {
        let callingBroker = await db.query.broker.findFirst({
          where: eq(broker.name, 'Calling')
        });
        if (!callingBroker) {
          const newBrokerId = createId();
          await db.insert(broker).values({
            id: newBrokerId,
            name: 'Calling',
            majorAgency: userAgency,
            isVip: false
          });
          callingBroker = await db.query.broker.findFirst({
            where: eq(broker.id, newBrokerId)
          });
        }
        finalBrokerId = callingBroker?.id || null;
      } catch (brokerErr) {
        console.error('Failed to resolve or create Calling broker:', brokerErr);
      }
    }

    const generatedId = createId();

    // Calling / Entry selects `office` (e.g. 'rawasi', 'azm', 'mazaya'); prioritize `office` over default `agency`
    const resolvedAgency =
      normalizeOfficeOrAgency(body.office) ||
      normalizeOfficeOrAgency(body.agency) ||
      userAgency;

    const candidateValues: any = {
      id: generatedId,
      shelfId: nextShelfId,
      passportNumber: body.passportData.passportNumber,
      surname: body.passportData.surname,
      givenNames: body.passportData.givenNames,
      dateOfBirth: parseDateInput(body.passportData.dateOfBirth) || new Date(),
      gender: body.passportData.gender,
      nationality: sanitizeNationality(body.passportData?.nationality, body.personalInfo?.country, body.passportData?.issuingCountry),
      issuingCountry: body.passportData.issuingCountry,
      dateOfIssue: parseDateInput(body.passportData.dateOfIssue) || new Date(),
      dateOfExpiry: parseDateInput(body.passportData.dateOfExpiry) || new Date(),
      placeOfBirth: body.passportData.placeOfBirth,

      idNumber: body.personalInfo.idNumber,
      job: body.personalInfo.job,
      maritalStatus: body.personalInfo.maritalStatus,
      numberOfChildren: body.personalInfo.numberOfChildren || 0,
      religion: body.personalInfo.religion,
      bloodType: body.personalInfo.bloodType,
      height: body.personalInfo.height,
      weight: body.personalInfo.weight,
      phone: body.personalInfo.phone,
      email: body.personalInfo.email,
      address: body.personalInfo.address,
      city: body.personalInfo.city,
      state: body.personalInfo.state,
      country: body.personalInfo.country,
      educationLevel: body.personalInfo.educationLevel,
      languages: body.personalInfo.languages,
      workExperience: body.personalInfo.workExperience,
      skills: body.personalInfo.skills,
      medicalStatus: body.personalInfo.medicalStatus || 'Pending',
      biometricStatus: body.personalInfo.biometricStatus || 'Pending',
      medicalDate: parseDateInput(body.personalInfo.medicalDate),
      biometricDate: parseDateInput(body.personalInfo.biometricDate),
      knownConditions: body.personalInfo.knownConditions,
      emergencyContactName: body.personalInfo.emergencyContactName,
      emergencyContactRelation: body.personalInfo.emergencyContactRelation,
      emergencyContactPhone: body.personalInfo.emergencyContactPhone,
      emergencyContactAddress: body.personalInfo.emergencyContactAddress,
      additionalPhones: body.personalInfo.additionalPhones || [],
      brokerId: finalBrokerId || null,
      brokerPhone: body.brokerPhone ? String(body.brokerPhone).trim() : (body.personalInfo?.brokerPhone ? String(body.personalInfo.brokerPhone).trim() : null),

      passportImageUrl,
      facePhotoUrl,
      fullBodyPhotoUrl,
      cocDocumentUrl,
      medicalDocumentUrl,
      candidateIdImageUrl,
      relativeIdImageUrl,
      labourId: body.personalInfo?.labourId || null,
      videoUrl: videoUrl || null,
      quickVideoUrl: videoUrl && !videoUrl.startsWith('http') ? videoUrl : null,
      status: (req.body.isRequested || req.body.visaSelected || req.body.status === 'visa selected' || body.isRequested || body.visaSelected || body.status === 'visa selected') ? 'visa selected' : 'pending',
      agency: resolvedAgency,
      majorAgency: userAgency,
      salary: body.personalInfo?.salary || '1000SR',
      allowVideo: (body.allowVideo || req.body.allowVideo) ? true : false,
      registeredById,
      price: body.price || req.body.price || null,
      
      // Visa Selected Direct Registration fields
      isRequested: (req.body.isRequested === true || req.body.isRequested === 'true' || body.isRequested === true),
      visaSelected: (req.body.visaSelected === true || req.body.visaSelected === 'true' || body.visaSelected === true),
      agencyStatus: body.agencyStatus || req.body.agencyStatus || 'Under Process',
      processStatus: body.processStatus || req.body.processStatus || 'Pending',
      visaOrContractNumber: body.visaOrContractNumber || req.body.visaOrContractNumber || null,
      visaDate: (req.body.visaDate || body.visaDate)
        ? parseDateInput(body.visaDate ?? req.body.visaDate)
        : ((req.body.isRequested === true || req.body.isRequested === 'true' || body.isRequested === true || req.body.visaSelected === true || req.body.visaSelected === 'true' || body.visaSelected === true || body.status === 'visa selected') ? new Date() : null)
    };

    await db.insert(candidate).values(candidateValues);

    const createdCandidate = await db.query.candidate.findFirst({
      where: eq(candidate.id, generatedId)
    });

    if (!createdCandidate) {
      throw new Error('Failed to retrieve candidate after creation');
    }



    // If quickRegistrationId is provided, mark it as promoted
    if (body.quickRegistrationId) {
      try {
        const qrRecord = await db.query.quickRegistration.findFirst({
          where: eq(quickRegistration.id, body.quickRegistrationId)
        });
        if (qrRecord) {
          await db.update(candidate)
            .set({ allowVideo: qrRecord.allowVideo })
            .where(eq(candidate.id, createdCandidate.id));
        }

        await db.update(quickRegistration)
          .set({
            promotedAt: new Date(),
            promotedCandidateId: createdCandidate.id,
            verificationStatus: 'promoted',
            musanedHoldImageUrl: null
          })
          .where(eq(quickRegistration.id, body.quickRegistrationId));
      } catch (promotionError) {
        console.error(`[DEBUG] Failed to update QuickRegistration promotion:`, promotionError);
      }
    }

    res.status(201).json(createdCandidate);
  } catch (error: any) {
    console.error('Failed to create candidate:', error);
    if (error.message?.includes('Duplicate entry') || error.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({ error: 'A candidate with this Passport Number already exists in the system.' });
    }
    const dbErr = error.cause?.message || error.message || String(error);
    res.status(500).json({ error: `Database Error: ${dbErr}` });
  }
});

// GET /api/candidates/by-passport/:passportNumber
router.get('/by-passport/:passportNumber', async (req: Request, res: Response) => {
  try {
    const session = await getSession(req);
    const userAgency = getMajorAgencyFromServerUser(session?.user);
    const { passportNumber } = req.params;
    const passportUpper = passportNumber.trim().toUpperCase();

    const cand = await db.query.candidate.findFirst({
      where: (c, { eq, and }) => and(
        eq(sql`upper(${c.passportNumber})`, passportUpper),
        eq(c.majorAgency, userAgency)
      ),
      columns: { givenNames: true, surname: true }
    });

    if (!cand) {
      return res.json({ found: false });
    }

    res.json({
      found: true,
      fullName: `${cand.surname} ${cand.givenNames}`.trim()
    });
  } catch (err: any) {
    console.error('Failed to lookup candidate by passport:', err);
    res.status(500).json({ error: 'Failed to look up candidate: ' + err.message });
  }
});

// GET /api/candidates/:id
router.get('/:id', async (req: Request, res: Response) => {
  try {
    const session = await getSession(req);
    const userAgency = getMajorAgencyFromServerUser(session?.user);
    const role = (session?.user as any)?.role;
    const isSuperAdmin = role === 'super_admin';
    const { id } = req.params;

    const c = await db.query.candidate.findFirst({
      where: eq(candidate.id, id),
    });

    if (!c) {
      return res.status(404).json({ error: 'Candidate not found' });
    }

    if (!isSuperAdmin && c.majorAgency && userAgency && c.majorAgency.toLowerCase() !== userAgency.toLowerCase()) {
      return res.status(404).json({ error: 'Candidate not found in your agency' });
    }

    // Fetch related data safely without allowing auxiliary failures to crash candidate retrieval
    let brokerData: any = null;
    let latestCV: any[] = [];
    let registeredByData: any[] = [];

    try {
      if (c.brokerId) {
        brokerData = await db.query.broker.findFirst({ where: eq(broker.id, c.brokerId) });
      }
    } catch (e) {
      console.warn('[CANDIDATES] Warning fetching broker:', e);
    }

    try {
      latestCV = await db.select({ id: generatedCV.id, templateId: generatedCV.templateId })
        .from(generatedCV).where(eq(generatedCV.candidateId, id))
        .orderBy(sql`${generatedCV.createdAt} DESC`).limit(1);
    } catch (e) {
      console.warn('[CANDIDATES] Warning fetching latest CV:', e);
    }

    try {
      if (c.registeredById) {
        registeredByData = await db.select({ name: user.name }).from(user).where(eq(user.id, c.registeredById)).limit(1);
      }
    } catch (e) {
      console.warn('[CANDIDATES] Warning fetching registeredBy user:', e);
    }

    // Look up linked QuickRegistration safely if available
    let entryVideoUrl: string | null = null;
    try {
      if (c.passportNumber) {
        const passportUpper = c.passportNumber.trim().toUpperCase();
        const [linkedQr] = await db.select({ videoUrl: quickRegistration.videoUrl })
          .from(quickRegistration)
          .where(sql`UPPER(${quickRegistration.passportNumber}) = ${passportUpper} AND ${quickRegistration.videoUrl} IS NOT NULL`)
          .limit(1);
        entryVideoUrl = linkedQr?.videoUrl ?? null;
      }
    } catch (qrErr) {
      console.warn('[CANDIDATES] Warning fetching linked QuickRegistration video:', qrErr);
    }

    const formatDate = (date: Date | string | null | undefined) => {
      if (!date) return '';
      const d = new Date(date);
      return isNaN(d.getTime()) ? '' : d.toISOString().split('T')[0];
    };

    const safeIsoString = (dateVal: any): string | null => {
      if (!dateVal) return null;
      const d = new Date(dateVal);
      return isNaN(d.getTime()) ? null : d.toISOString();
    };

    const formatted = {
      id: c.id,
      shelfId: c.shelfId,
      cvDeadline: formatDate(c.cvDeadline),
      passportData: {
        passportNumber: c.passportNumber,
        surname: c.surname,
        givenNames: c.givenNames,
        dateOfBirth: formatDate(c.dateOfBirth),
        gender: c.gender,
        nationality: c.nationality,
        issuingCountry: c.issuingCountry,
        dateOfIssue: formatDate(c.dateOfIssue),
        dateOfExpiry: formatDate(c.dateOfExpiry),
        placeOfBirth: c.placeOfBirth,
      },
      personalInfo: {
        idNumber: c.idNumber || c.passportNumber,
        job: c.job || '',
        maritalStatus: c.maritalStatus,
        numberOfChildren: c.numberOfChildren,
        religion: c.religion,
        bloodType: c.bloodType,
        height: c.height,
        weight: c.weight,
        phone: c.phone,
        email: c.email,
        address: c.address,
        city: c.city,
        state: c.state,
        country: c.country,
        educationLevel: c.educationLevel,
        languages: Array.isArray(c.languages) ? c.languages : (typeof c.languages === 'string' ? (() => { try { const p = JSON.parse(c.languages as string); return Array.isArray(p) ? p : []; } catch { return []; } })() : []),
        workExperience: Array.isArray(c.workExperience) ? c.workExperience : (typeof c.workExperience === 'string' ? (() => { try { const p = JSON.parse(c.workExperience as string); return Array.isArray(p) ? p : []; } catch { return []; } })() : []),
        skills: Array.isArray(c.skills) ? c.skills : (typeof c.skills === 'string' ? (() => { try { const p = JSON.parse(c.skills as string); return Array.isArray(p) ? p : []; } catch { return []; } })() : []),
        medicalStatus: c.medicalStatus,
        biometricStatus: c.biometricStatus,
        medicalDate: formatDate(c.medicalDate),
        biometricDate: formatDate(c.biometricDate),
        knownConditions: c.knownConditions,
        emergencyContactName: c.emergencyContactName,
        emergencyContactRelation: c.emergencyContactRelation,
        emergencyContactPhone: c.emergencyContactPhone,
        emergencyContactAddress: c.emergencyContactAddress,
        additionalPhones: Array.isArray(c.additionalPhones) ? c.additionalPhones : (typeof c.additionalPhones === 'string' ? (() => { try { const p = JSON.parse(c.additionalPhones as any); return Array.isArray(p) ? p : []; } catch { return []; } })() : []),
        brokerId: c.brokerId || '',
        cocDocumentUrl: encryptPath(c.cocDocumentUrl),
        medicalDocumentUrl: encryptPath(c.medicalDocumentUrl),
        candidateIdImageUrl: encryptPath(c.candidateIdImageUrl),
        relativeIdImageUrl: encryptPath(c.relativeIdImageUrl),
        labourId: c.labourId || '',
        salary: c.salary || '1000SR',
      },
      passportImageUrl: encryptPath(c.passportImageUrl),
      facePhotoUrl: encryptPath(c.facePhotoUrl),
      fullBodyPhotoUrl: encryptPath(c.fullBodyPhotoUrl),
      cocDocumentUrl: encryptPath(c.cocDocumentUrl),
      medicalDocumentUrl: encryptPath(c.medicalDocumentUrl),
      candidateIdImageUrl: encryptPath(c.candidateIdImageUrl),
      relativeIdImageUrl: encryptPath(c.relativeIdImageUrl),
      labourId: c.labourId || '',
      status: c.status,
      isRequested: c.isRequested,
      visaOrContractNumber: c.visaOrContractNumber || null,
      videoUrl: encryptPath(c.videoUrl),
      Youtube_URL: c.videoUrl,
      // Fall back to the Entry video if the candidate's own quickVideoUrl is absent
      quickVideoUrl: encryptPath(c.quickVideoUrl ?? entryVideoUrl),
      deployedDate: c.deployedDate ? formatDate(c.deployedDate) : null,
      registeredAt: safeIsoString(c.registeredAt) || '',
      broker: brokerData || null,
      brokerPhone: c.brokerPhone || null,
      visaSelected: c.visaSelected,
      visaDate: c.visaDate ? formatDate(c.visaDate) : null,
      salary: c.salary || '1000SR',
      isLocked: c.isLocked ?? false,
      cvDownloaded: c.cvDownloaded ?? false,
      latestCVTemplate: latestCV[0]?.templateId || null,
      registeredBy: registeredByData[0]?.name || 'Admin',
      agency: getSafeAgencyDisplay(c.agency, c.majorAgency),
      allowVideo: c.allowVideo ?? false,
      price: isSuperAdmin ? c.price : null,
    };
    res.json(formatted);
  } catch (error: any) {
    console.error('Failed to get candidate:', error);
    res.status(500).json({ 
      error: error?.message || 'Failed to load candidate',
      details: error?.stack || String(error)
    });
  }
});

// PUT /api/candidates/:id
router.put('/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const parseResult = candidateBodySchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({ error: 'Invalid candidate update data structure', details: parseResult.error.format() });
    }
    const body = parseResult.data as any;
    
    const priceVal = body.price;
    delete body.price;
    if (body.personalInfo) {
      delete body.personalInfo.price;
    }

    // Resolve logged in user from session to populate registeredById
    let registeredById = body.registeredById || null;
    console.log('[DEBUG] PUT /candidates/:id - body.registeredById:', body.registeredById);

    let userAgency = 'Sky';
    try {
      const session = await getSession(req);
      if (session?.user?.id) {
        registeredById = session.user.id;
        userAgency = getMajorAgencyFromServerUser(session?.user);
        console.log('[DEBUG] Resolved registeredById from server session in PUT:', registeredById, 'Agency:', userAgency);
      }
    } catch (sessionError) {
      console.error('[DEBUG] Failed to get session in PUT candidate route:', sessionError);
    }

    const [
      passportImageUrl,
      facePhotoUrl,
      fullBodyPhotoUrl,
      cocDocumentUrl,
      medicalDocumentUrl,
      candidateIdImageUrl,
      relativeIdImageUrl,
      videoUrl
    ] = await Promise.all([
      uploadToLocal(body.passportImageUrl, 'passports'),
      uploadToLocal(body.facePhotoUrl, 'faces'),
      uploadToLocal(body.fullBodyPhotoUrl, 'fullbody'),
      uploadToLocal(body.personalInfo.cocDocumentUrl, 'coc'),
      uploadToLocal(body.personalInfo.medicalDocumentUrl, 'medical'),
      uploadToLocal(body.personalInfo.candidateIdImageUrl, 'candidate-id'),
      uploadToLocal(body.personalInfo.relativeIdImageUrl, 'relative-id'),
      uploadToLocal(body.videoUrl, 'videos')
    ]);

    const existingCandidate = await db.query.candidate.findFirst({ where: eq(candidate.id, id) });
    if (!existingCandidate || existingCandidate.majorAgency !== userAgency) return res.status(404).json({ error: 'Candidate not found' });

    let visaDateVal = existingCandidate.visaDate;
    if (body.visaSelected) {
      visaDateVal = existingCandidate.visaDate || new Date();
    } else if (body.visaSelected === false) {
      visaDateVal = null;
    }

    const updateData: any = {
      passportNumber: body.passportData.passportNumber,
      surname: body.passportData.surname,
      givenNames: body.passportData.givenNames,
      dateOfBirth: parseDateInput(body.passportData.dateOfBirth) || new Date(),
      gender: body.passportData.gender,
      nationality: sanitizeNationality(body.passportData?.nationality, body.personalInfo?.country, body.passportData?.issuingCountry),
      issuingCountry: body.passportData.issuingCountry,
      dateOfIssue: parseDateInput(body.passportData.dateOfIssue) || new Date(),
      dateOfExpiry: parseDateInput(body.passportData.dateOfExpiry) || new Date(),
      placeOfBirth: body.passportData.placeOfBirth,

      idNumber: body.personalInfo.idNumber,
      job: body.personalInfo.job,
      maritalStatus: body.personalInfo.maritalStatus,
      numberOfChildren: body.personalInfo.numberOfChildren || 0,
      religion: body.personalInfo.religion,
      bloodType: body.personalInfo.bloodType,
      height: body.personalInfo.height,
      weight: body.personalInfo.weight,
      phone: body.personalInfo.phone,
      email: body.personalInfo.email,
      address: body.personalInfo.address,
      city: body.personalInfo.city,
      state: body.personalInfo.state,
      country: body.personalInfo.country,
      educationLevel: body.personalInfo.educationLevel,
      languages: body.personalInfo.languages,
      workExperience: body.personalInfo.workExperience,
      skills: body.personalInfo.skills,
      medicalStatus: body.personalInfo.medicalStatus,
      biometricStatus: body.personalInfo.biometricStatus,
      medicalDate: parseDateInput(body.personalInfo.medicalDate),
      biometricDate: parseDateInput(body.personalInfo.biometricDate),
      knownConditions: body.personalInfo.knownConditions,
      emergencyContactName: body.personalInfo.emergencyContactName,
      emergencyContactRelation: body.personalInfo.emergencyContactRelation,
      emergencyContactPhone: body.personalInfo.emergencyContactPhone,
      emergencyContactAddress: body.personalInfo.emergencyContactAddress,
      additionalPhones: body.personalInfo.additionalPhones || [],
      brokerId: body.personalInfo.brokerId || null,

      status: body.status,
      isRequested: body.isRequested,
      visaSelected: body.visaSelected,
      majorAgency: userAgency,
      visaDate: visaDateVal,
      salary: body.personalInfo?.salary || '1000SR',
      processStatus: body.processStatus || existingCandidate.processStatus || 'Pending',
      allowVideo: body.allowVideo ? true : false,
      price: priceVal !== undefined ? priceVal : existingCandidate.price
    };

    if (passportImageUrl) updateData.passportImageUrl = passportImageUrl;
    if (facePhotoUrl) updateData.facePhotoUrl = facePhotoUrl;
    if (fullBodyPhotoUrl) updateData.fullBodyPhotoUrl = fullBodyPhotoUrl;
    if (cocDocumentUrl) updateData.cocDocumentUrl = cocDocumentUrl;
    if (medicalDocumentUrl) updateData.medicalDocumentUrl = medicalDocumentUrl;
    if (candidateIdImageUrl) updateData.candidateIdImageUrl = candidateIdImageUrl;
    if (relativeIdImageUrl) updateData.relativeIdImageUrl = relativeIdImageUrl;
    if (body.personalInfo?.labourId !== undefined) updateData.labourId = body.personalInfo.labourId;
    if (body.brokerPhone !== undefined) {
      updateData.brokerPhone = body.brokerPhone ? String(body.brokerPhone).trim() : null;
    }
    
    if (videoUrl) {
      if (videoUrl.startsWith('http')) {
        updateData.videoUrl = videoUrl;
      } else {
        updateData.quickVideoUrl = videoUrl;
      }
    }

    if (!existingCandidate.registeredById && registeredById) {
      updateData.registeredById = registeredById;
    }

    const updatedAgency = normalizeOfficeOrAgency(body.office) || normalizeOfficeOrAgency(body.agency);
    if (updatedAgency) {
      updateData.agency = updatedAgency;
    } else if (!existingCandidate.agency || ['daera', 'daira'].includes(existingCandidate.agency.trim().toLowerCase())) {
      updateData.agency = userAgency;
    }

    await db.update(candidate)
      .set(updateData)
      .where(eq(candidate.id, id));

    const updatedCandidate = await db.query.candidate.findFirst({
      where: eq(candidate.id, id)
    });

    res.json(updatedCandidate);
  } catch (error: any) {
    console.error('Failed to update candidate:', error);
    if (error.message?.includes('Duplicate entry') || error.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({ error: 'A candidate with this Passport Number already exists.' });
    }
    const dbErr = error.cause?.message || error.message || String(error);
    res.status(500).json({ error: `Database Error: ${dbErr}` });
  }
});

// PATCH /api/candidates/bulk-cv-downloaded
router.patch('/bulk-cv-downloaded', async (req: Request, res: Response) => {
  try {
    const { candidateIds, cvDownloaded } = req.body;
    if (!Array.isArray(candidateIds) || candidateIds.length === 0) {
      return res.status(400).json({ error: 'candidateIds must be a non-empty array' });
    }
    
    await db.update(candidate)
      .set({ cvDownloaded })
      .where(inArray(candidate.id, candidateIds));

    // If marked as downloaded, make sure GeneratedCV entries exist
    if (cvDownloaded) {
      for (const id of candidateIds) {
        try {
          const existing = await db.query.generatedCV.findFirst({
            where: eq(generatedCV.candidateId, id)
          });
          if (!existing) {
            const cand = await db.query.candidate.findFirst({
              where: eq(candidate.id, id)
            });
            if (cand) {
              await db.insert(generatedCV).values({
                candidateId: id,
                templateId: 'rawasi',
                facePhotoUrl: cand.facePhotoUrl || '',
                fullBodyPhotoUrl: cand.fullBodyPhotoUrl || ''
              });
            }
          }
        } catch (cvErr) {
          console.warn(`[BULK-CV] Failed to auto-create GeneratedCV for candidate ${id}:`, cvErr);
        }
      }
    }
    
    res.json({ success: true, updatedCount: candidateIds.length });
  } catch (error: any) {
    console.error('Failed to bulk update cvDownloaded:', error);
    res.status(500).json({ error: error?.message || 'Failed to bulk update cvDownloaded' });
  }
});

// PATCH /api/candidates/:id
router.patch('/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const body = req.body;

    console.log(`[PATCH] /api/candidates/${id}`, body);

    const session = await getSession(req);
    const userAgency = getMajorAgencyFromServerUser(session?.user);

    if (body.medicalStatus === 'Unfit') {
      body.isRequested = true;
      // Delete CVs if they are UNFIT
      await db.delete(generatedCV).where(eq(generatedCV.candidateId, id));
    }

    if (body.isFlagged !== undefined) {
      body.isFlagged = Boolean(body.isFlagged);
    }

    // Process base64 files
    const docFields = [
      { key: 'passportImageUrl', dir: 'passports' },
      { key: 'facePhotoUrl', dir: 'faces' },
      { key: 'fullBodyPhotoUrl', dir: 'fullbody' },
      { key: 'cocDocumentUrl', dir: 'coc' },
      { key: 'medicalDocumentUrl', dir: 'medical' },
      { key: 'candidateIdImageUrl', dir: 'candidate-id' },
      { key: 'relativeIdImageUrl', dir: 'relative-id' }
    ];

    for (const field of docFields) {
      if (body[field.key]) {
        body[field.key] = sanitizeIncomingPath(body[field.key]);
        if (body[field.key].startsWith('data:')) {
          try {
            body[field.key] = await uploadToLocal(body[field.key], field.dir);
          } catch (uploadErr) {
            console.error(`Failed to upload ${field.key} in PATCH:`, uploadErr);
          }
        }
      }
    }

    let quickVideoUrlVal = body.quickVideoUrl;
    if (quickVideoUrlVal) {
      quickVideoUrlVal = sanitizeIncomingPath(quickVideoUrlVal);
      if (quickVideoUrlVal.startsWith('data:')) {
        try {
          quickVideoUrlVal = await uploadToLocal(quickVideoUrlVal, 'videos');
        } catch (uploadErr) {
          console.error(`Failed to upload quickVideoUrl in PATCH:`, uploadErr);
        }
      }
    }

    const existingCandidate = await db.query.candidate.findFirst({ where: eq(candidate.id, id) });
    if (!existingCandidate || existingCandidate.majorAgency !== userAgency) return res.status(404).json({ error: 'Candidate not found' });

    let visaDateVal = body.visaDate !== undefined ? parseDateInput(body.visaDate) : undefined;
    if (body.visaSelected !== undefined) {
      if (body.visaSelected) {
        visaDateVal = (body.visaDate ? parseDateInput(body.visaDate) : null) || existingCandidate.visaDate || new Date();
      } else {
        visaDateVal = null;
      }
    }

    let flaggedAtVal = body.flaggedAt !== undefined ? parseDateInput(body.flaggedAt) : undefined;
    if (body.isFlagged !== undefined) {
      if (body.isFlagged) {
        flaggedAtVal = (existingCandidate as any).flaggedAt || new Date();
      } else {
        flaggedAtVal = null;
      }
    }

    const updateData: any = {};
    const stringFields = [
      'shelfId', 'passportNumber', 'surname', 'givenNames', 'gender', 'nationality',
      'issuingCountry', 'placeOfBirth', 'idNumber', 'job', 'maritalStatus', 'religion',
      'bloodType', 'height', 'weight', 'phone', 'email', 'address', 'city', 'state',
      'country', 'educationLevel', 'medicalStatus', 'biometricStatus', 'knownConditions',
      'emergencyContactName', 'emergencyContactRelation', 'emergencyContactPhone',
      'emergencyContactAddress', 'passportImageUrl', 'facePhotoUrl', 'fullBodyPhotoUrl',
      'cocDocumentUrl', 'medicalDocumentUrl', 'candidateIdImageUrl', 'relativeIdImageUrl',
      'labourId', 'status', 'processStatus', 'agency', 'salary', 'price', 'visaOrContractNumber', 'sponsorName', 'destination', 'applicationNumber', 'brokerPhone'
    ];

    stringFields.forEach(f => {
      if (body[f] !== undefined) updateData[f] = body[f];
    });

    if (body.office !== undefined || body.agency !== undefined) {
      const normalized = normalizeOfficeOrAgency(body.office ?? body.agency);
      if (normalized) {
        updateData.agency = normalized;
      } else {
        delete updateData.agency;
      }
    }

    const dateFields = ['dateOfBirth', 'dateOfIssue', 'dateOfExpiry', 'medicalDate', 'biometricDate', 'cvDeadline'];
    dateFields.forEach(f => {
      if (body[f] !== undefined) updateData[f] = parseDateInput(body[f]);
    });

    const jsonFields = ['languages', 'workExperience', 'skills', 'additionalPhones'];
    jsonFields.forEach(f => {
      if (body[f] !== undefined) updateData[f] = body[f];
    });

    const booleanFields = ['isRequested', 'isFlagged', 'visaSelected', 'isLocked', 'cvDownloaded', 'allowVideo'];
    booleanFields.forEach(f => {
      if (body[f] !== undefined) updateData[f] = Boolean(body[f]);
    });

    if (body.numberOfChildren !== undefined) updateData.numberOfChildren = parseInt(body.numberOfChildren) || 0;
    if (body.brokerId !== undefined) updateData.brokerId = body.brokerId || null;

    if (quickVideoUrlVal !== undefined) updateData.quickVideoUrl = quickVideoUrlVal;
    if (body.videoUrl !== undefined) updateData.videoUrl = sanitizeIncomingPath(body.videoUrl);
    if (visaDateVal !== undefined) updateData.visaDate = visaDateVal;
    if (flaggedAtVal !== undefined) updateData.flaggedAt = flaggedAtVal;
    
    if (body.deployedDate !== undefined) {
      updateData.deployedDate = parseDateInput(body.deployedDate);
    }

    if (Object.keys(updateData).length === 0) {
      return res.status(400).json({ error: 'No valid candidate fields recognized for update. Received payload: ' + JSON.stringify(req.body) });
    }

    await db.update(candidate)
      .set(updateData)
      .where(eq(candidate.id, id));

    const updated = await db.query.candidate.findFirst({
      where: eq(candidate.id, id)
    });

    if (updated && (updateData.cvDownloaded === true)) {
      const existing = await db.query.generatedCV.findFirst({
        where: eq(generatedCV.candidateId, id)
      });
      if (!existing) {
        await db.insert(generatedCV).values({
          candidateId: id,
          templateId: 'rawasi',
          facePhotoUrl: updated.facePhotoUrl || '',
          fullBodyPhotoUrl: updated.fullBodyPhotoUrl || ''
        });
      }
    }

    res.json(updated);
  } catch (error: any) {
    console.error('Failed to update candidate:', error);
    res.status(500).json({ error: error.message || String(error) });
  }
});

// DELETE /api/candidates/:id
router.delete('/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const session = await getSession(req);
    const userAgency = getMajorAgencyFromServerUser(session?.user);

    const existingCandidate = await db.query.candidate.findFirst({ where: eq(candidate.id, id) });
    if (!existingCandidate || existingCandidate.majorAgency !== userAgency) {
      return res.status(404).json({ error: 'Candidate not found' });
    }

    await db.transaction(async (tx) => {
      // 1. Delete generated CVs
      await tx.delete(generatedCV).where(eq(generatedCV.candidateId, id));

      // 2. Delete invoices
      await tx.delete(invoice).where(eq(invoice.candidateId, id));

      // 3. Delete notifications
      await tx.delete(notification).where(eq(notification.candidateId, id));

      // 4. Update QuickRegistration promotions
      await tx.update(quickRegistration)
        .set({ promotedCandidateId: null, verificationStatus: 'pending' })
        .where(eq(quickRegistration.promotedCandidateId, id));

      // 5. Delete the candidate
      await tx.delete(candidate).where(eq(candidate.id, id));
    });

    res.json({ success: true });
  } catch (error: any) {
    console.error('Failed to delete candidate:', error);
    res.status(500).json({ error: error?.message || 'Failed to delete candidate' });
  }
});

export default router;
