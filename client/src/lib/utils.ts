import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatDate(dateString: string): string {
  if (!dateString) return '';
  const date = new Date(dateString);
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

export function getDownloadUrl(path: string | null | undefined) {
  if (!path) return '';
  if (path.startsWith('http') || path.startsWith('data:')) return path;

  const baseUrl = (process.env.NEXT_PUBLIC_API_URL || process.env.NEXT_PUBLIC_BETTER_AUTH_URL || 'http://localhost:4000').replace(/\/$/, '');
  const cleanPath = path.startsWith('/') ? path.substring(1) : path;
  return `${baseUrl}/api/files/${cleanPath}`;
}

export function getFileUrl(path: string | null | undefined) {
  if (!path) return '';
  if (path.startsWith('http') || path.startsWith('data:')) return path;
  
  const baseUrl = (process.env.NEXT_PUBLIC_API_URL || process.env.NEXT_PUBLIC_BETTER_AUTH_URL || 'http://localhost:4000').replace(/\/$/, '');
  
  // Ensure the path uses our new secure proxy route
  const cleanPath = path.startsWith('/') ? path.substring(1) : path;
  return `${baseUrl}/api/assets/${cleanPath}`;
}

export function generateId(): string {
  return `CND-${String(Math.floor(Math.random() * 900) + 100)}`;
}

export function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export async function compressImage(dataUrl: string, maxWidth = 1200, quality = 0.7): Promise<string> {
  return new Promise((resolve, _reject) => {
    if (!dataUrl) return resolve(dataUrl);
    // If it's already a hosted URL or a server-relative path, don't try to compress it
    if (dataUrl.startsWith('http') || dataUrl.startsWith('uploads/') || dataUrl.startsWith('/uploads/')) return resolve(dataUrl);

    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        let width = img.width;
        let height = img.height;

        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }

        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(dataUrl);
        
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      } catch (err) {
        console.error('Compression error:', err);
        resolve(dataUrl); // Fallback to original
      }
    };
    img.onerror = () => resolve(dataUrl); // Fallback to original on error
    img.src = dataUrl;
  });
}

export function cleanLabourId(val: string | null | undefined): string {
  if (!val) return '';
  const clean = val.trim();
  if (
    clean.includes('/') ||
    clean.includes('\\') ||
    clean.startsWith('ENC-') ||
    clean.startsWith('http') ||
    /\.(jpg|jpeg|png|gif|pdf|webp)$/i.test(clean)
  ) {
    return '';
  }
  return clean;
}

export function hasWorkExperience(candidate: any): boolean {
  if (!candidate) return false;
  let exps = candidate.personalInfo?.workExperience || candidate.workExperience;
  if (!exps) return false;

  if (typeof exps === 'string') {
    try {
      exps = JSON.parse(exps);
    } catch {
      exps = [];
    }
  }

  if (!Array.isArray(exps) || exps.length === 0) return false;

  return exps.some((exp: any) => {
    if (!exp) return false;
    const status = (exp.experienceStatus || '').toLowerCase().trim();
    if (status === 'have experience' || status === 'experienced') return true;
    if (exp.country && String(exp.country).trim().length > 0) return true;
    if (exp.yearsOfExperience) {
      const yrs = parseFloat(String(exp.yearsOfExperience));
      if (!isNaN(yrs) && yrs > 0) return true;
    }
    return false;
  });
}

/**
 * Counts available candidates under a broker, excluding visa-selected candidates.
 */
export function getBrokerAvailableCandidateCount(broker: {
  candidates?: Array<{ visaSelected?: boolean | null }>;
  _count?: { candidates?: number; availableCandidates?: number };
}): number {
  if (typeof broker?._count?.availableCandidates === 'number') {
    return broker._count.availableCandidates;
  }
  if (Array.isArray(broker?.candidates)) {
    return broker.candidates.filter(c => c.visaSelected !== true).length;
  }
  return broker?._count?.candidates || 0;
}

/**
 * Extracts calendar year, month (0-indexed), and day without timezone rollover
 * for YYYY-MM-DD strings and exact UTC-midnight ISO timestamps.
 */
export function getCalendarDateParts(
  dateInput: string | Date | null | undefined
): { year: number; month: number; day: number } | null {
  if (!dateInput) return null;
  if (typeof dateInput === 'string') {
    const str = dateInput.trim();
    if (!str) return null;
    const dateOnlyMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateOnlyMatch) {
      return {
        year: Number(dateOnlyMatch[1]),
        month: Number(dateOnlyMatch[2]) - 1,
        day: Number(dateOnlyMatch[3]),
      };
    }
    const d = new Date(str);
    if (isNaN(d.getTime())) return null;
    if (/T00:00:00(?:\.000)?Z$/i.test(str)) {
      return {
        year: d.getUTCFullYear(),
        month: d.getUTCMonth(),
        day: d.getUTCDate(),
      };
    }
    return {
      year: d.getFullYear(),
      month: d.getMonth(),
      day: d.getDate(),
    };
  }

  if (isNaN(dateInput.getTime())) return null;
  return {
    year: dateInput.getFullYear(),
    month: dateInput.getMonth(),
    day: dateInput.getDate(),
  };
}

/**
 * Counts exact whole calendar days elapsed from `dateInput` up to today (0 = Today).
 */
export function getCalendarDayDiff(dateInput: string | Date | null | undefined): number | null {
  const parts = getCalendarDateParts(dateInput);
  if (!parts) return null;
  const now = new Date();
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const selectedUtc = Date.UTC(parts.year, parts.month, parts.day);
  return Math.round((todayUtc - selectedUtc) / (1000 * 60 * 60 * 24));
}

/**
 * Converts a YYYY-MM-DD `<input type="date">` value to noon UTC ISO so storage/retrieval
 * never shifts across timezones (-11h to +11h).
 */
export function toNoonUtcIso(dateInput: string | null | undefined): string | null {
  if (!dateInput) return null;
  const str = dateInput.trim();
  if (!str) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return `${str}T12:00:00.000Z`;
  }
  const d = new Date(str);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * Converts a date value to a local/calendar YYYY-MM-DD string for `<input type="date">`.
 */
export function toInputDateString(dateInput: string | Date | null | undefined): string {
  const parts = getCalendarDateParts(dateInput);
  if (!parts) return '';
  return `${parts.year}-${String(parts.month + 1).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

/**
 * Formats a date string as M/D/YYYY without timezone off-by-one shifts.
 */
export function formatCalendarDateMDY(dateInput: string | Date | null | undefined): string {
  const parts = getCalendarDateParts(dateInput);
  if (!parts) return '—';
  return `${parts.month + 1}/${parts.day}/${parts.year}`;
}

