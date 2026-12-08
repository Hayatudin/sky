import fs from 'fs';
import path from 'path';
import { db } from '../db';
import { quickRegistration } from '../db/schema';
import { and, inArray, isNotNull, sql } from 'drizzle-orm';
import { decryptPath } from './crypto';

const MIME_TO_EXT: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'video/x-matroska': 'mkv',
  'video/x-msvideo': 'avi',
  'video/3gpp': '3gp',
  'video/x-m4v': 'm4v',
  'video/mpeg': 'mpeg',
};

const VALID_VIDEO_EXTS = new Set(['mp4', 'mov', 'webm', 'mkv', 'avi', '3gp', 'm4v', 'mpeg', 'mpg']);

export function isYouTubeUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  return /(?:youtube\.com|youtu\.be)/i.test(url);
}

/**
 * Resolves the best directly downloadable video source for a candidate,
 * skipping YouTube webpage links and falling back to QuickRegistration video.
 */
export function resolveDownloadableVideoSource(
  cand: { videoUrl?: string | null; Youtube_URL?: string | null; quickVideoUrl?: string | null } | null | undefined,
  entryVideoUrl?: string | null
): string | null {
  if (!cand && !entryVideoUrl) return null;
  const candidates = [cand?.videoUrl, cand?.Youtube_URL, cand?.quickVideoUrl, entryVideoUrl];
  for (const raw of candidates) {
    if (!raw || typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed || trimmed === 'null' || trimmed === 'undefined') continue;
    if (isYouTubeUrl(trimmed)) continue;
    return trimmed;
  }
  return null;
}

/**
 * Batch-fetches QuickRegistration videoUrl fallbacks keyed by UPPER(TRIM(passportNumber)).
 */
export async function getEntryVideoMap(
  passportNumbers: Array<string | null | undefined>
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const normalizedPassports = Array.from(
    new Set(
      passportNumbers
        .map((p) => (typeof p === 'string' ? p.trim().toUpperCase() : ''))
        .filter(Boolean)
    )
  );
  if (normalizedPassports.length === 0) return map;

  try {
    const rows = await db
      .select({
        passportNumber: quickRegistration.passportNumber,
        videoUrl: quickRegistration.videoUrl,
      })
      .from(quickRegistration)
      .where(
        and(
          inArray(sql`UPPER(TRIM(${quickRegistration.passportNumber}))`, normalizedPassports),
          isNotNull(quickRegistration.videoUrl)
        )
      );

    for (const row of rows) {
      const key = (row.passportNumber || '').trim().toUpperCase();
      const val = (row.videoUrl || '').trim();
      if (key && val && !map.has(key)) {
        map.set(key, val);
      }
    }
  } catch (err) {
    console.warn('[VIDEO-HELPER] Failed to fetch QuickRegistration video map:', err);
  }
  return map;
}

function normalizeExt(rawExt: string | null | undefined): string {
  const clean = (rawExt || '').replace(/^\./, '').toLowerCase();
  if (VALID_VIDEO_EXTS.has(clean)) return clean;
  return 'mp4';
}

/**
 * Reads a candidate's video from base64 data URL, local public/uploads disk, or remote URL.
 */
export async function getVideoBufferAndExt(
  rawSource: string
): Promise<{ buffer: Buffer; ext: string } | null> {
  if (!rawSource || isYouTubeUrl(rawSource)) return null;

  let clean = rawSource.trim();

  if (clean.startsWith('data:')) {
    const match = clean.match(/^data:([^;]+);base64,(.+)$/);
    if (!match) return null;
    const mime = match[1].toLowerCase().trim();
    if (!mime.startsWith('video/') && mime !== 'application/octet-stream') return null;
    const ext = MIME_TO_EXT[mime] || normalizeExt(mime.split('/')[1]);
    return { buffer: Buffer.from(match[2], 'base64'), ext };
  }

  if (clean.includes('/api/assets/')) {
    clean = clean.split('/api/assets/')[1] || clean;
  } else if (clean.includes('/api/files/')) {
    clean = clean.split('/api/files/')[1] || clean;
  }

  if (clean.startsWith('ENC-')) {
    clean = decryptPath(clean);
  }

  if (!clean.startsWith('http://') && !clean.startsWith('https://')) {
    const relPath = clean.replace(/^\/+/, '').replace(/\\/g, '/');
    const safeRel = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
    const candidates = [
      path.join(process.cwd(), 'public', safeRel),
      path.join(process.cwd(), 'public', 'uploads', safeRel),
      path.join(process.cwd(), safeRel),
      path.join(process.cwd(), '..', 'public', safeRel),
    ];

    for (const candidatePath of candidates) {
      if (fs.existsSync(candidatePath) && fs.statSync(candidatePath).isFile()) {
        const buffer = await fs.promises.readFile(candidatePath);
        const ext = normalizeExt(path.extname(candidatePath));
        return { buffer, ext };
      }
    }
    return null;
  }

  if (isYouTubeUrl(clean)) return null;

  try {
    const res = await fetch(clean, { signal: AbortSignal.timeout(60000) });
    if (!res.ok) return null;
    const contentType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (contentType.includes('text/html')) return null;

    let ext = MIME_TO_EXT[contentType] || '';
    if (!ext) {
      try {
        ext = path.extname(new URL(clean).pathname);
      } catch {
        ext = '';
      }
    }
    const buffer = Buffer.from(await res.arrayBuffer());
    return { buffer, ext: normalizeExt(ext) };
  } catch (err) {
    console.warn(`[VIDEO-HELPER] Remote video fetch failed (${clean}):`, err);
    return null;
  }
}

/**
 * Resolves and adds the candidate's downloadable video into a JSZip archive alongside their CV.
 */
export async function appendCandidateVideoToZip(
  zip: any,
  candItem: {
    videoUrl?: string | null;
    Youtube_URL?: string | null;
    quickVideoUrl?: string | null;
    passportNumber?: string | null;
  },
  baseName: string,
  entryVideoUrl?: string | null
): Promise<boolean> {
  try {
    const source = resolveDownloadableVideoSource(candItem, entryVideoUrl);
    if (!source) return false;
    const video = await getVideoBufferAndExt(source);
    if (!video) return false;
    zip.file(`${baseName}.${video.ext}`, video.buffer, { compression: 'STORE' });
    return true;
  } catch (err) {
    console.warn(`[VIDEO-HELPER] Failed attaching video for ${baseName}:`, err);
    return false;
  }
}
