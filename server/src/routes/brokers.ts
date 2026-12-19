import { Router, Request, Response } from 'express';
import { db } from '../db';
import { broker, leader, candidate, quickRegistration, generatedCV } from '../db/schema';
import { eq, inArray, and, gte, lte, or, like, sql } from 'drizzle-orm';
import { getSession } from '../lib/auth-helper';
import { getMajorAgencyFromServerUser } from '../lib/agency-helper';
import { encryptPath } from '../lib/crypto';
import { getEntryVideoMap } from '../lib/video-helper';

const router = Router();

// Helper: fetch isLocked values for all brokers
async function getBrokerLockMap(): Promise<Record<string, boolean>> {
  try {
    const rows = await db.select({ id: broker.id, isLocked: broker.isLocked }).from(broker);
    const map: Record<string, boolean> = {};
    for (const row of rows) {
      map[row.id] = row.isLocked;
    }
    return map;
  } catch (e) {
    console.warn('[BROKER] Could not fetch isLocked column, defaulting all to false:', e);
    return {};
  }
}

// Helper: fetch single broker isLocked
async function getBrokerIsLocked(id: string): Promise<boolean> {
  try {
    const row = await db.query.broker.findFirst({
      where: eq(broker.id, id),
      columns: { isLocked: true }
    });
    return row?.isLocked ?? false;
  } catch (e) {
    console.warn('[BROKER] Could not fetch isLocked for broker', id, e);
    return false;
  }
}

// Helper: set broker isLocked
async function setBrokerIsLocked(id: string, locked: boolean): Promise<void> {
  await db.update(broker)
    .set({ isLocked: locked })
    .where(eq(broker.id, id));
}

// GET /api/brokers
router.get('/', async (req: Request, res: Response) => {
  try {
    const session = await getSession(req);
    const userAgency = getMajorAgencyFromServerUser(session?.user);

    // MySQL 5.7 compatible — no lateral joins, manual lookups
    // Query brokers belonging to this agency or VIP brokers
    const brokersList = await db.select().from(broker)
      .where(or(eq(broker.majorAgency, userAgency), eq(broker.isVip, true)))
      .orderBy(broker.name);

    const vipBrokerIds = new Set(brokersList.filter(b => b.isVip).map(b => b.id));

    const leadersList = await db.select({ id: leader.id, name: leader.name }).from(leader);
    const leaderMap = new Map(leadersList.map(l => [l.id, l]));
    const lockMap = await getBrokerLockMap();

    // Batch fetch all candidates
    const allCandidates = await db.select({
      id: candidate.id,
      givenNames: candidate.givenNames,
      surname: candidate.surname,
      passportNumber: candidate.passportNumber,
      facePhotoUrl: candidate.facePhotoUrl,
      fullBodyPhotoUrl: candidate.fullBodyPhotoUrl,
      brokerId: candidate.brokerId,
      majorAgency: candidate.majorAgency,
      visaSelected: candidate.visaSelected,
    }).from(candidate);

    // Filter candidates: keep if they belong to this agency
    const filteredCandidates = allCandidates.filter(c => c.majorAgency === userAgency);

    // Batch fetch all generatedCVs
    const allGeneratedCVs = await db.select({
      id: generatedCV.id,
      templateId: generatedCV.templateId,
      candidateId: generatedCV.candidateId,
    }).from(generatedCV);

    const cvsByCandidateId = new Map<string, any[]>();
    for (const cv of allGeneratedCVs) {
      if (!cvsByCandidateId.has(cv.candidateId)) cvsByCandidateId.set(cv.candidateId, []);
      cvsByCandidateId.get(cv.candidateId)!.push(cv);
    }

    const candidatesByBrokerId = new Map<string, any[]>();
    for (const c of filteredCandidates) {
      const bid = c.brokerId || '__none__';
      if (!candidatesByBrokerId.has(bid)) candidatesByBrokerId.set(bid, []);
      candidatesByBrokerId.get(bid)!.push({
        ...c,
        generatedCVs: cvsByCandidateId.get(c.id) || [],
      });
    }

    const augmented = brokersList.map((b: any) => {
      const brokerCandidates = candidatesByBrokerId.get(b.id) || [];
      const availableCandidatesCount = brokerCandidates.filter(c => c.visaSelected !== true).length;
      return {
        id: b.id,
        name: b.name,
        phone: b.phone ?? null,
        leaderId: b.leaderId,
        isLocked: lockMap[b.id] ?? b.isLocked ?? false,
        isVip: b.isVip,
        majorAgency: b.majorAgency,
        createdAt: typeof b.createdAt === 'string' ? b.createdAt : b.createdAt.toISOString(),
        candidates: brokerCandidates,
        leader: b.leaderId ? (leaderMap.get(b.leaderId) || null) : null,
        _count: {
          candidates: brokerCandidates.length,
          availableCandidates: availableCandidatesCount,
        },
      };
    });

    res.json(augmented);
  } catch (error: any) {
    console.error('Error fetching brokers:', error);
    res.status(500).json({ error: 'Failed to fetch brokers', message: error?.message || String(error) });
  }
});

// POST /api/brokers
router.post('/', async (req: Request, res: Response) => {
  try {
    const session = await getSession(req);
    const userAgency = (session?.user as any)?.majorAgency || 'Sky';
    const role = (session?.user as any)?.role;
    const isSuperAdmin = role === 'super_admin';

    const { name, isVip, phone } = req.body;
    
    if (!name) return res.status(400).json({ error: 'Broker name is required' });

    let finalIsVip = false;
    let finalAgency = userAgency;

    if (isVip === true || isVip === 'true') {
      if (!isSuperAdmin) {
        return res.status(403).json({ error: 'Only super admins can create VIP brokers' });
      }
      finalIsVip = true;
      finalAgency = 'Shared';
    }

    // Generate CUID-like ID manually: cl + 23 alphanumeric characters = 25 chars
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let randomPart = '';
    for (let i = 0; i < 23; i++) {
      randomPart += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    const brokerId = 'cl' + randomPart;

    await db.insert(broker).values({
      id: brokerId,
      name: name.trim(),
      phone: phone ? phone.trim() : null,
      majorAgency: finalAgency,
      isVip: finalIsVip,
    });

    // Auto-assign new broker to matching Leader group ('Sky OFFICE' or 'Fenero OFFICE')
    try {
      const leaderName = finalIsVip ? 'VIP OFFICE' : (userAgency === 'Fenero' ? 'Fenero OFFICE' : 'Sky OFFICE');
      const leaderRows = await db.select({ id: leader.id })
        .from(leader)
        .where(eq(leader.name, leaderName))
        .limit(1);

      let officeLeaderId = null;
      if (leaderRows.length > 0) {
        officeLeaderId = leaderRows[0].id;
      } else {
        // Auto-create leader office if missing
        const newLeaderId = 'cl' + Array.from({length: 23}, () => chars.charAt(Math.floor(Math.random() * chars.length))).join('');
        await db.insert(leader).values({
          id: newLeaderId,
          name: leaderName
        });
        officeLeaderId = newLeaderId;
      }
      
      if (officeLeaderId) {
        await db.update(broker)
          .set({ leaderId: officeLeaderId })
          .where(eq(broker.id, brokerId));
        console.log(`[BROKER-CREATE] Automatically assigned new broker "${name.trim()}" to Leader "${leaderName}"`);
      }
    } catch (e) {
      console.warn('[BROKER-CREATE] Failed to auto-assign/create office leader:', e);
    }
    
    const createdBroker = await db.query.broker.findFirst({
      where: eq(broker.id, brokerId)
    });

    res.json({
      ...createdBroker,
      _count: { candidates: 0 }
    });
  } catch (error: any) {
    console.error('Error creating broker:', error);
    if (error.message?.includes('Duplicate entry') || error.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({ error: 'A broker with this name already exists' });
    }
    // Changed to return detailed error to help diagnose issues in production
    res.status(500).json({ 
      error: 'Failed to create broker. Please try again.', 
      details: error.message || String(error) 
    });
  }
});

// POST /api/brokers/move-candidates-bulk — Move specific candidates to another broker in bulk
router.post('/move-candidates-bulk', async (req: Request, res: Response) => {
  try {
    const { candidateIds, targetBrokerId } = req.body;

    if (!candidateIds || !Array.isArray(candidateIds) || candidateIds.length === 0) {
      return res.status(400).json({ error: 'Candidate IDs array is required' });
    }

    if (!targetBrokerId) {
      return res.status(400).json({ error: 'Target broker ID is required' });
    }

    // Verify target broker exists
    const targetBroker = await db.query.broker.findFirst({ where: eq(broker.id, targetBrokerId) });
    if (!targetBroker) {
      return res.status(404).json({ error: 'Target broker not found' });
    }

    // Move candidates
    const [result] = await db.update(candidate)
      .set({ brokerId: targetBrokerId })
      .where(inArray(candidate.id, candidateIds));

    const movedCount = (result as any).affectedRows || 0;
    console.log(`[BROKER-MOVE-BULK] Moved ${movedCount} candidate(s) to "${targetBroker.name}"`);

    res.json({
      success: true,
      movedCount,
      message: `Successfully moved ${movedCount} candidate(s) to "${targetBroker.name}"`
    });
  } catch (error: any) {
    console.error('Failed to move candidates in bulk:', error);
    res.status(500).json({ error: error.message || 'Failed to move candidates' });
  }
});

// GET /api/brokers/:id/candidates
router.get('/:id/candidates', async (req: Request, res: Response) => {
  try {
    const session = await getSession(req);
    const userAgency = (session?.user as any)?.majorAgency || 'Sky';
    const { id } = req.params;
    const { search, interval, startDate, endDate } = req.query;

    const brokerRecord = await db.query.broker.findFirst({
      where: eq(broker.id, id),
    });

    if (!brokerRecord || (!brokerRecord.isVip && brokerRecord.majorAgency !== userAgency)) {
      return res.status(404).json({ error: 'Broker not found' });
    }

    const conditions: any[] = [eq(candidate.brokerId, id)];

    if (!brokerRecord.isVip) {
      conditions.push(eq(candidate.majorAgency, userAgency));
    }

    if (interval && interval !== 'ALL') {
      const now = new Date();
      let from = new Date(now);
      if (interval === '1D') from.setDate(from.getDate() - 1);
      else if (interval === '1W') from.setDate(from.getDate() - 7);
      else if (interval === '1M') from.setMonth(from.getMonth() - 1);
      else if (interval === '1Y') from.setFullYear(from.getFullYear() - 1);
      conditions.push(gte(candidate.registeredAt, from));
    }
    if (startDate) conditions.push(gte(candidate.registeredAt, new Date(startDate as string)));
    if (endDate) conditions.push(lte(candidate.registeredAt, new Date(endDate as string)));

    if (search) {
      const searchStr = `%${search}%`;
      conditions.push(
        or(
          like(candidate.givenNames, searchStr),
          like(candidate.surname, searchStr),
          like(candidate.passportNumber, searchStr)
        )
      );
    }

    const candidatesList = await db.select().from(candidate)
      .where(and(...conditions))
      .orderBy(sql`${candidate.registeredAt} DESC`);

    // Batch fetch generatedCVs for these candidates
    const candidateIds = candidatesList.map(c => c.id);
    const cvsList = candidateIds.length > 0
      ? await db.select({ id: generatedCV.id, templateId: generatedCV.templateId, facePhotoUrl: generatedCV.facePhotoUrl, fullBodyPhotoUrl: generatedCV.fullBodyPhotoUrl, createdAt: generatedCV.createdAt, candidateId: generatedCV.candidateId })
          .from(generatedCV).where(inArray(generatedCV.candidateId, candidateIds))
      : [];
    const cvsMap = new Map<string, any[]>();
    for (const cv of cvsList) {
      if (!cvsMap.has(cv.candidateId)) cvsMap.set(cv.candidateId, []);
      cvsMap.get(cv.candidateId)!.push(cv);
    }

    // Resolve lock status
    const isLocked = await getBrokerIsLocked(id);

    // Resolve requester role
    const role = (session?.user as any)?.role;
    const isSuperAdmin = role === 'super_admin';
    const entryVideoMap = await getEntryVideoMap(candidatesList.map((c: any) => c.passportNumber));

    const augmentedBroker = {
      ...brokerRecord,
      phone: brokerRecord.phone ?? null,
      isLocked,
      candidates: candidatesList.map((c: any) => {
        const entryVideoUrl = c.passportNumber
          ? entryVideoMap.get(c.passportNumber.trim().toUpperCase())
          : null;
        return {
          ...c,
          videoUrl: encryptPath(c.videoUrl) || null,
          Youtube_URL: c.videoUrl || null,
          quickVideoUrl: encryptPath(c.quickVideoUrl ?? entryVideoUrl) || null,
          broker: { id: brokerRecord.id, name: brokerRecord.name, phone: brokerRecord.phone ?? null },
          price: isSuperAdmin ? (c.price ?? null) : null,
          generatedCVs: cvsMap.get(c.id) || [],
        };
      }),
    };

    res.json(augmentedBroker);
  } catch (error) {
    console.error('Error fetching broker candidates:', error);
    res.status(500).json({ error: 'Failed to fetch broker candidates' });
  }
});

// POST /api/brokers/:id/move-candidates — Move all candidates to another broker
router.post('/:id/move-candidates', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { targetBrokerId } = req.body;

    if (!targetBrokerId) {
      return res.status(400).json({ error: 'Target broker ID is required' });
    }

    if (id === targetBrokerId) {
      return res.status(400).json({ error: 'Cannot move candidates to the same broker' });
    }

    // Verify source broker exists
    const sourceBroker = await db.query.broker.findFirst({ where: eq(broker.id, id) });
    if (!sourceBroker) {
      return res.status(404).json({ error: 'Source broker not found' });
    }

    // Verify target broker exists
    const targetBroker = await db.query.broker.findFirst({ where: eq(broker.id, targetBrokerId) });
    if (!targetBroker) {
      return res.status(404).json({ error: 'Target broker not found' });
    }

    // Move all candidates
    const [candidateResult] = await db.update(candidate)
      .set({ brokerId: targetBrokerId })
      .where(eq(candidate.brokerId, id));

    // Also move quick registrations
    await db.update(quickRegistration)
      .set({ brokerId: targetBrokerId })
      .where(eq(quickRegistration.brokerId, id));

    const movedCount = (candidateResult as any).affectedRows || 0;
    console.log(`[BROKER-MOVE] Moved ${movedCount} candidates from "${sourceBroker.name}" to "${targetBroker.name}"`);

    res.json({
      success: true,
      movedCount,
      message: `Successfully moved ${movedCount} candidate(s) from "${sourceBroker.name}" to "${targetBroker.name}"`
    });
  } catch (error: any) {
    console.error('Failed to move candidates:', error);
    res.status(500).json({ error: error.message || 'Failed to move candidates' });
  }
});

// DELETE /api/brokers/:id — Delete broker directly
router.delete('/:id', async (req: Request, res: Response) => {
  try {
    const session = await getSession(req);
    const userAgency = (session?.user as any)?.majorAgency || 'Sky';
    const role = (session?.user as any)?.role;
    const isSuperAdmin = role === 'super_admin';
    const { id } = req.params;

    // Check if broker exists
    const brokerRecord = await db.query.broker.findFirst({ where: eq(broker.id, id) });
    if (!brokerRecord || (!brokerRecord.isVip && brokerRecord.majorAgency !== userAgency)) {
      return res.status(404).json({ error: 'Broker not found' });
    }

    if (brokerRecord.isVip && !isSuperAdmin) {
      return res.status(403).json({ error: 'Only super admins can delete VIP brokers' });
    }

    // Disconnect all candidates (set brokerId to null)
    await db.update(candidate)
      .set({ brokerId: null })
      .where(eq(candidate.brokerId, id));

    // Disconnect all quick registrations
    await db.update(quickRegistration)
      .set({ brokerId: null })
      .where(eq(quickRegistration.brokerId, id));

    // Delete the broker
    await db.delete(broker)
      .where(eq(broker.id, id));

    console.log(`[BROKER-DELETE] Broker "${brokerRecord.name}" deleted.`);

    res.json({ success: true, message: `Broker "${brokerRecord.name}" deleted successfully` });
  } catch (error: any) {
    console.error('Failed to delete broker:', error);
    res.status(500).json({ error: error.message || 'Failed to delete broker' });
  }
});

// PATCH /api/brokers/:id — Update broker details (e.g. phone, name)
router.patch('/:id', async (req: Request, res: Response) => {
  try {
    const session = await getSession(req);
    const userAgency = (session?.user as any)?.majorAgency || 'Sky';
    const { id } = req.params;
    const { phone, name } = req.body;

    const brokerRecord = await db.query.broker.findFirst({ where: eq(broker.id, id) });
    if (!brokerRecord || (!brokerRecord.isVip && brokerRecord.majorAgency !== userAgency)) {
      return res.status(404).json({ error: 'Broker not found' });
    }

    const updateData: any = {};
    if (phone !== undefined) {
      updateData.phone = phone ? phone.trim() : null;
    }
    if (name !== undefined && name.trim()) {
      updateData.name = name.trim();
    }

    if (Object.keys(updateData).length > 0) {
      await db.update(broker).set(updateData).where(eq(broker.id, id));
    }

    const updated = await db.query.broker.findFirst({ where: eq(broker.id, id) });
    res.json(updated);
  } catch (error: any) {
    console.error('Failed to update broker:', error);
    res.status(500).json({ error: error.message || 'Failed to update broker' });
  }
});

// PATCH /api/brokers/:id/toggle-lock — Lock/Unlock broker (hides/shows CVs)
router.patch('/:id/toggle-lock', async (req: Request, res: Response) => {
  try {
    const session = await getSession(req);
    const userAgency = (session?.user as any)?.majorAgency || 'Sky';
    const { id } = req.params;

    // Find the broker
    const brokerRecord = await db.query.broker.findFirst({ where: eq(broker.id, id) });
    if (!brokerRecord || (!brokerRecord.isVip && brokerRecord.majorAgency !== userAgency)) {
      return res.status(404).json({ error: 'Broker not found' });
    }

    const currentLockState = await getBrokerIsLocked(id);
    const newLockState = !currentLockState;

    // Toggle the lock status
    await setBrokerIsLocked(id, newLockState);

    // Re-fetch broker to return
    const updated = await db.query.broker.findFirst({ where: eq(broker.id, id) });

    console.log(`[BROKER-LOCK] Broker "${updated?.name}" ${newLockState ? 'LOCKED' : 'UNLOCKED'}`);

    res.json({
      ...updated,
      isLocked: newLockState
    });
  } catch (error: any) {
    console.error('Failed to toggle broker lock:', error);
    res.status(500).json({ error: error.message || 'Failed to toggle broker lock' });
  }
});

// POST /api/brokers/:id/lock-candidates — Lock or unlock a batch of candidates for a broker
router.post('/:id/lock-candidates', async (req: Request, res: Response) => {
  try {
    const session = await getSession(req);
    const userAgency = (session?.user as any)?.majorAgency || 'Sky';
    const role = (session?.user as any)?.role;
    if (role === 'genaral') {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const { id } = req.params;
    const { candidateIds, isLocked = true } = req.body;

    if (!Array.isArray(candidateIds) || candidateIds.length === 0) {
      return res.status(400).json({ error: 'candidateIds must be a non-empty array' });
    }

    const brokerRecord = await db.query.broker.findFirst({ where: eq(broker.id, id) });
    if (!brokerRecord || (!brokerRecord.isVip && brokerRecord.majorAgency !== userAgency)) {
      return res.status(404).json({ error: 'Broker not found' });
    }

    const validIds = candidateIds.filter((cid): cid is string => typeof cid === 'string' && cid.trim().length > 0);
    if (validIds.length === 0) {
      return res.status(400).json({ error: 'No valid candidate IDs provided' });
    }

    const lockState = Boolean(isLocked);
    const conditions = [eq(candidate.brokerId, id), inArray(candidate.id, validIds)];
    if (!brokerRecord.isVip) {
      conditions.push(eq(candidate.majorAgency, userAgency));
    }

    const [updateResult] = await db.update(candidate)
      .set({ isLocked: lockState })
      .where(and(...conditions));

    const updatedCount = (updateResult as any)?.affectedRows ?? validIds.length;
    console.log(`[BROKER-CANDIDATES-LOCK] Broker "${brokerRecord.name}": ${lockState ? 'LOCKED' : 'UNLOCKED'} ${updatedCount} candidate(s)`);

    res.json({
      success: true,
      updatedCount,
      isLocked: lockState,
      candidateIds: validIds,
    });
  } catch (error: any) {
    console.error('Failed to bulk lock broker candidates:', error);
    res.status(500).json({ error: error?.message || 'Failed to update candidate lock status' });
  }
});

// POST /api/brokers/move-bulk — Move multiple brokers to a leader
router.post('/move-bulk', async (req: Request, res: Response) => {
  try {
    const session = await getSession(req);
    const userAgency = (session?.user as any)?.majorAgency || 'Sky';
    const role = (session?.user as any)?.role;
    const isSuperAdmin = role === 'super_admin';
    const { brokerIds, leaderId } = req.body; // leaderId can be string or null

    if (!brokerIds || !Array.isArray(brokerIds) || brokerIds.length === 0) {
      return res.status(400).json({ error: 'Broker IDs array is required' });
    }

    // If leaderId is provided, verify it exists
    if (leaderId !== null && leaderId !== undefined && leaderId !== '') {
      const leaderRow = await db.query.leader.findFirst({ where: eq(leader.id, leaderId) });
      if (!leaderRow) {
        return res.status(404).json({ error: 'Target leader not found' });
      }
    }

    // Update the leaderId of all specified brokers that belong to the user's agency (unless superadmin)
    let condition = inArray(broker.id, brokerIds);
    if (!isSuperAdmin) {
      condition = and(inArray(broker.id, brokerIds), eq(broker.majorAgency, userAgency)) as any;
    }

    await db.update(broker)
      .set({ leaderId: leaderId || null })
      .where(condition);

    console.log(`[BROKER-MOVE-BULK] Moved ${brokerIds.length} brokers to leader: ${leaderId || 'None'}`);

    res.json({ success: true, movedCount: brokerIds.length });
  } catch (error: any) {
    console.error('Failed to move brokers in bulk via Drizzle:', error);
    res.status(500).json({ error: error.message || 'Failed to move brokers in bulk' });
  }
});

// PATCH /api/brokers/:id/leader — Assign or change broker's leader
router.patch('/:id/leader', async (req: Request, res: Response) => {
  try {
    const session = await getSession(req);
    const userAgency = (session?.user as any)?.majorAgency || 'Sky';
    const { id } = req.params;
    const { leaderId } = req.body; // Can be string or null

    // Find the broker
    const brokerRecord = await db.query.broker.findFirst({ where: eq(broker.id, id) });
    if (!brokerRecord || (!brokerRecord.isVip && brokerRecord.majorAgency !== userAgency)) {
      return res.status(404).json({ error: 'Broker not found' });
    }

    // If leaderId is provided, make sure the leader exists
    if (leaderId !== null && leaderId !== undefined && leaderId !== '') {
      const leaderRow = await db.query.leader.findFirst({ where: eq(leader.id, leaderId) });
      if (!leaderRow) {
        return res.status(404).json({ error: 'Target leader not found' });
      }
    }

    // Update the broker's leaderId
    await db.update(broker)
      .set({ leaderId: leaderId || null })
      .where(eq(broker.id, id));

    // Fetch broker count and info cleanly
    const updated = await db.query.broker.findFirst({ where: eq(broker.id, id) });

    // Fetch leader details
    let leaderObj = null;
    if (leaderId) {
      leaderObj = await db.query.leader.findFirst({ where: eq(leader.id, leaderId) }) || null;
    }

    const responseObj = {
      ...updated,
      leader: leaderObj
    };

    console.log(`[BROKER-LEADER] Moved broker "${brokerRecord.name}" to leader: ${leaderObj?.name || 'None'}`);

    res.json(responseObj);
  } catch (error: any) {
    console.error('Failed to update broker leader:', error);
    res.status(500).json({ error: error.message || 'Failed to update broker leader' });
  }
});

// POST /api/brokers/:id/change-template — Bulk change CV template for all candidates under broker
router.post('/:id/change-template', async (req: Request, res: Response) => {
  try {
    const session = await getSession(req);
    const userAgency = (session?.user as any)?.majorAgency || 'Sky';
    const { id } = req.params;
    const { templateId } = req.body;

    if (!templateId) {
      return res.status(400).json({ error: 'Template ID is required' });
    }

    // Verify broker exists — MySQL 5.7 compatible (no lateral joins)
    const [brokerRecord] = await db.select().from(broker).where(eq(broker.id, id)).limit(1);
    if (!brokerRecord || (!brokerRecord.isVip && brokerRecord.majorAgency !== userAgency)) {
      return res.status(404).json({ error: 'Broker not found' });
    }

    const candConditions = [eq(candidate.brokerId, id)];
    if (!brokerRecord.isVip) {
      candConditions.push(eq(candidate.majorAgency, userAgency));
    }

    const brokerCandidates = await db.select({
      id: candidate.id,
      facePhotoUrl: candidate.facePhotoUrl,
      fullBodyPhotoUrl: candidate.fullBodyPhotoUrl,
    }).from(candidate).where(and(...candConditions));

    const candidateIdsList = brokerCandidates.map(c => c.id);
    const existingCVs = candidateIdsList.length > 0
      ? await db.select({ id: generatedCV.id, candidateId: generatedCV.candidateId })
          .from(generatedCV).where(inArray(generatedCV.candidateId, candidateIdsList))
      : [];
    const existingCVMap = new Map(existingCVs.map(cv => [cv.candidateId, cv.id]));

    let updatedCount = 0;
    for (const cand of brokerCandidates) {
      const existingCvId = existingCVMap.get(cand.id);
      if (existingCvId) {
        await db.update(generatedCV).set({ templateId }).where(eq(generatedCV.id, existingCvId));
      } else {
        await db.insert(generatedCV).values({
          candidateId: cand.id,
          templateId,
          facePhotoUrl: cand.facePhotoUrl,
          fullBodyPhotoUrl: cand.fullBodyPhotoUrl,
        });
      }
      updatedCount++;
    }

    console.log(`[BROKER-TEMPLATE] Updated ${updatedCount} candidates of broker "${brokerRecord.name}" to template "${templateId}"`);

    res.json({
      success: true,
      updatedCount,
      message: `Successfully updated ${updatedCount} candidate(s) to template "${templateId.toUpperCase()}"`
    });
  } catch (error: any) {
    console.error('Failed to change broker templates:', error);
    res.status(500).json({ error: error.message || 'Failed to change broker templates' });
  }
});

export default router;
