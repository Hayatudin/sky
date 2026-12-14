import { api } from '@/lib/api';
import { CV_TEMPLATES, normalizeTemplateId } from '@/lib/cv-templates';
import { delay, getFileUrl } from '@/lib/utils';

const VIDEO_MIME_TO_EXT: Record<string, string> = {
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
 * Triggers a browser download for a Blob using a temporary object URL.
 */
export function downloadBlob(blob: Blob, name: string): void {
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.style.display = 'none';
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
  }, 10000);
}

/**
 * Computes the standard single-CV base filename (`<FirstName>_<BrokerName>`).
 */
export function getSingleCvFileName(candidate: any): string {
  const firstName = (candidate?.passportData?.givenNames || candidate?.givenNames || 'CV').replace(/[^a-zA-Z0-9]/g, '') || 'CV';
  const brokerName = (candidate?.broker?.name || 'NoBroker').replace(/[^a-zA-Z0-9]/g, '') || 'NoBroker';
  return `${firstName}_${brokerName}`;
}

/**
 * Computes the standard bulk-CV base filename (`<Given>_<Surname>_<Template>_<PassportNo>`).
 */
export function getBulkCvFileName(
  candidate: any,
  templates: Array<{ id: string; name: string }>,
  fallbackTemplateId: string
): string {
  const pData = candidate?.passportData || {};
  const pNo = pData.passportNumber || candidate?.passportNumber || candidate?.id?.slice?.(-6) || 'CV';
  const givenNames = pData.givenNames || candidate?.givenNames || '';
  const surname = pData.surname || candidate?.surname || '';
  const namePart = `${givenNames}_${surname}`.trim().replace(/\s+/g, '_');

  const rawTemplateId = candidate?.latestCVTemplate || fallbackTemplateId;
  const templateId = normalizeTemplateId(rawTemplateId);
  const templateObj = templates.find(t => t.id === templateId) || CV_TEMPLATES.find(t => t.id === templateId);
  const templateName = templateObj ? templateObj.name.replace(/\s+/g, '_') : 'Rawasi';

  return `${namePart}_${templateName}_${pNo}`.replace(/[^a-zA-Z0-9_]/g, '');
}

/**
 * Picks the best directly downloadable video source on a candidate object, skipping YouTube webpage links.
 */
export function resolveCandidateVideoSource(candidate: any): string | null {
  if (!candidate) return null;
  const sources = [candidate.videoUrl, candidate.Youtube_URL, candidate.quickVideoUrl];
  for (const raw of sources) {
    if (!raw || typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed || trimmed === 'null' || trimmed === 'undefined') continue;
    if (isYouTubeUrl(trimmed)) continue;
    return trimmed;
  }
  return null;
}

function normalizeVideoExt(rawExt: string | null | undefined): string {
  const clean = (rawExt || '').replace(/^\./, '').toLowerCase();
  if (VALID_VIDEO_EXTS.has(clean)) return clean;
  return 'mp4';
}

function toFetchableAssetUrl(source: string): string {
  // Rewrite protected /api/files/ paths to the CORS-enabled /api/assets/ proxy when possible
  let normalized = source.trim();
  if (normalized.includes('/api/files/')) {
    normalized = normalized.replace('/api/files/', '/api/assets/');
  }
  return getFileUrl(normalized);
}

/**
 * Fetches a candidate's video file as a Blob with its inferred extension.
 * Optionally queries `/api/candidates/:id` if video fields are absent on lightweight candidate records.
 */
export async function fetchCandidateVideoBlob(
  candidate: any,
  fetchFullIfMissing = false
): Promise<{ blob: Blob; ext: string } | null> {
  if (!candidate) return null;

  let source = resolveCandidateVideoSource(candidate);

  if (!source && fetchFullIfMissing && candidate.id) {
    try {
      const detailRes = await api(`/api/candidates/${candidate.id}`);
      if (detailRes.ok) {
        const fullCandidate = await detailRes.json();
        source = resolveCandidateVideoSource(fullCandidate);
      }
    } catch {
      // Ignore fallback lookup errors and continue without video
    }
  }

  if (!source) return null;

  const resolvedUrl = toFetchableAssetUrl(source);
  if (!resolvedUrl || isYouTubeUrl(resolvedUrl)) return null;

  try {
    const res = await fetch(resolvedUrl);
    if (!res.ok) return null;

    const contentType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (contentType.includes('text/html') || contentType.includes('application/json')) {
      return null;
    }

    const blob = await res.blob();
    if (!blob || blob.size === 0) return null;

    let ext = VIDEO_MIME_TO_EXT[contentType] || '';
    if (!ext) {
      try {
        const pathname = resolvedUrl.startsWith('http') ? new URL(resolvedUrl).pathname : resolvedUrl;
        const match = pathname.match(/\.([a-zA-Z0-9]{2,5})$/);
        ext = match?.[1] || '';
      } catch {
        ext = '';
      }
    }

    return { blob, ext: normalizeVideoExt(ext) };
  } catch (err) {
    console.warn('[CV-DOWNLOAD] Failed fetching candidate video:', err);
    return null;
  }
}

/**
 * Downloads a candidate's CV file and optionally their video file side-by-side using the same base filename.
 */
export async function downloadCvAndVideo(
  candidate: any,
  cvBlob: Blob,
  baseName: string,
  cvExtension: 'pdf' | 'jpg' | 'docx',
  options?: {
    includeVideo?: boolean;
    videoPromise?: Promise<{ blob: Blob; ext: string } | null>;
    isCancelled?: () => boolean;
  }
): Promise<{ videoDownloaded: boolean }> {
  const shouldIncludeVideo = options?.includeVideo === true;
  const video = shouldIncludeVideo
    ? await (options?.videoPromise ?? fetchCandidateVideoBlob(candidate, true))
    : null;

  if (options?.isCancelled?.()) {
    throw new Error('Cancelled');
  }

  downloadBlob(cvBlob, `${baseName}.${cvExtension}`);

  if (video) {
    await delay(350);
    if (options?.isCancelled?.()) {
      throw new Error('Cancelled');
    }
    downloadBlob(video.blob, `${baseName}.${video.ext}`);
    return { videoDownloaded: true };
  }

  return { videoDownloaded: false };
}

/**
 * Adds a candidate's video file into a bulk ZIP archive under the same base filename as their CV.
 */
export async function appendCandidateVideoToZip(
  zip: any,
  candidate: any,
  baseName: string
): Promise<boolean> {
  try {
    const video = await fetchCandidateVideoBlob(candidate, false);
    if (!video) return false;
    zip.file(`${baseName}.${video.ext}`, video.blob);
    return true;
  } catch (err) {
    console.warn(`[CV-DOWNLOAD] Skipping ZIP video for ${baseName}:`, err);
    return false;
  }
}
