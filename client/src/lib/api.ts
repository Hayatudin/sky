/**
 * Central API helper — cross-domain auth (Vercel frontend → cPanel backend).
 *
 * Strategy:
 * 1. Read token from better-auth cookie if readable (not HttpOnly)
 * 2. Fall back to getSession() API call for the fresh token
 * 3. Cache the token for 4 minutes to avoid hammering the auth endpoint
 * 4. On 401: force a live getSession() call bypassing all caches, then retry
 * 5. Proactive refresh: refresh token every 3 minutes in the background
 */

import { getSession } from './auth-client';

const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL ||
  process.env.NEXT_PUBLIC_BETTER_AUTH_URL ||
  'http://localhost:4000'
).replace(/\/$/, '');

// ── Token cache ───────────────────────────────────────────────────────────────
const CACHE_TTL_MS   = 4 * 60 * 1000;   // 4 min normal cache
const REFRESH_MS     = 3 * 60 * 1000;   // proactive refresh every 3 min

let cachedToken:   string | null = null;
let cacheExpiry:   number        = 0;
let refreshTimer:  ReturnType<typeof setTimeout> | null = null;
let pendingFetch:  Promise<string | null> | null = null;

// ── Cookie reader ─────────────────────────────────────────────────────────────
function readSessionCookie(): string | null {
  if (typeof document === 'undefined') return null;
  const patterns = [
    /(?:^|;\s*)better-auth\.session_token=([^;]+)/,
    /(?:^|;\s*)better-auth_session_token=([^;]+)/,
    /(?:^|;\s*)__Secure-better-auth\.session_token=([^;]+)/,
    /(?:^|;\s*)session_token=([^;]+)/,
  ];
  for (const re of patterns) {
    const m = document.cookie.match(re);
    if (m) return decodeURIComponent(m[1]);
  }
  return null;
}

const TRANSIENT_STATUS_CODES = new Set([408, 429, 502, 503, 504]);
const IDEMPOTENT_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const DEFAULT_REQUEST_TIMEOUT_MS = 30000;
const HEAVY_REQUEST_TIMEOUT_MS = 90000;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isAbortOrTimeoutError(err: any): boolean {
  return err?.name === 'AbortError' || err?.name === 'TimeoutError';
}

function isNetworkFailure(err: any): boolean {
  if (!err) return false;
  if (isAbortOrTimeoutError(err)) return true;
  if (err instanceof TypeError) return true;
  const msg = String(err?.message || '').toLowerCase();
  return msg.includes('failed to fetch') || msg.includes('network') || msg.includes('load failed');
}

// ── Force a live session fetch (bypasses all caches) ─────────────────────────
async function fetchFreshToken(): Promise<{ token: string | null; transientError: boolean }> {
  try {
    // Force a live HTTP call — no-store bypasses better-auth's cookie cache
    const sessionData = await getSession({
      fetchOptions: { cache: 'no-store' } as any,
    });
    const s = sessionData as any;
    if (s?.error && (!s?.error?.status || TRANSIENT_STATUS_CODES.has(s.error.status))) {
      return { token: null, transientError: true };
    }
    return { token: s?.data?.session?.token ?? s?.session?.token ?? null, transientError: false };
  } catch {
    return { token: null, transientError: true };
  }
}

// ── Main token getter ─────────────────────────────────────────────────────────
async function getAuthToken(forceRefresh = false): Promise<string | null> {
  // Return cached if still fresh and not forced
  if (!forceRefresh && cachedToken && Date.now() < cacheExpiry) {
    return cachedToken;
  }

  // De-duplicate concurrent requests
  if (pendingFetch) return pendingFetch;

  pendingFetch = (async () => {
    try {
      let token: string | null = null;
      let transientError = false;

      if (!forceRefresh) {
        // Try cookie first (fast, no network)
        token = readSessionCookie();
      }

      if (!token) {
        // Either forced refresh or cookie not readable — hit the server
        const fresh = await fetchFreshToken();
        token = fresh.token;
        transientError = fresh.transientError;
      }

      if (token) {
        cachedToken = token;
        cacheExpiry = Date.now() + CACHE_TTL_MS;
        scheduleProactiveRefresh();
      } else if (!transientError) {
        // Explicitly logged out / no active session — clear cache
        cachedToken = null;
        cacheExpiry = 0;
      } else if (cachedToken) {
        // Transient network hiccup during refresh — keep previous token rather than forcing 401
        return cachedToken;
      }

      return token;
    } catch {
      return cachedToken;
    } finally {
      pendingFetch = null;
    }
  })();

  return pendingFetch;
}

// ── Proactive background refresh ──────────────────────────────────────────────
function scheduleProactiveRefresh() {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(async () => {
    // Silently refresh in the background before the cache expires
    const { token: fresh } = await fetchFreshToken();
    if (fresh) {
      cachedToken = fresh;
      cacheExpiry = Date.now() + CACHE_TTL_MS;
      scheduleProactiveRefresh(); // schedule next refresh
    } else if (cachedToken) {
      // Retry background refresh sooner on transient blip
      refreshTimer = setTimeout(() => scheduleProactiveRefresh(), 30000);
    }
  }, REFRESH_MS);
}

/** Force clear — called on signout */
export function clearAuthTokenCache() {
  cachedToken = null;
  cacheExpiry = 0;
  if (refreshTimer) { clearTimeout(refreshTimer); refreshTimer = null; }
}

export interface ApiRequestOptions extends RequestInit {
  timeoutMs?: number;
  retries?: number;
}

// ── Main API call ─────────────────────────────────────────────────────────────
export async function api(path: string, options: ApiRequestOptions = {}): Promise<Response> {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const url = `${API_BASE_URL}${cleanPath}`;
  const method = (options.method || 'GET').toUpperCase();
  const isFormData = options.body instanceof FormData;
  const isHeavyPayload =
    isFormData ||
    (typeof options.body === 'string' && options.body.length > 256 * 1024) ||
    cleanPath.includes('/cv') ||
    cleanPath.includes('/upload') ||
    cleanPath.includes('/export');
  const timeoutMs = options.timeoutMs ?? (isHeavyPayload ? HEAVY_REQUEST_TIMEOUT_MS : DEFAULT_REQUEST_TIMEOUT_MS);
  const maxRetries = options.retries ?? (IDEMPOTENT_METHODS.has(method) ? 2 : 0);

  const { timeoutMs: _t, retries: _r, signal: callerSignal, ...fetchInit } = options;

  const makeSingleAttempt = async (token: string | null): Promise<Response> => {
    const controller = new AbortController();
    let timedOut = false;

    const onCallerAbort = () => controller.abort();
    if (callerSignal) {
      if (callerSignal.aborted) {
        controller.abort();
      } else {
        callerSignal.addEventListener('abort', onCallerAbort, { once: true });
      }
    }

    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const opts: RequestInit = {
        ...fetchInit,
        signal: controller.signal,
        headers: {
          ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
          ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
          ...fetchInit.headers,
        },
        credentials: 'include',
      };
      return await fetch(url, opts);
    } catch (err: any) {
      if (timedOut) {
        const timeoutErr = new Error('Request timed out on slow or unstable network. Please try again.');
        timeoutErr.name = 'TimeoutError';
        throw timeoutErr;
      }
      throw err;
    } finally {
      clearTimeout(timeoutId);
      if (callerSignal) {
        callerSignal.removeEventListener('abort', onCallerAbort);
      }
    }
  };

  const makeRequestWithRetry = async (token: string | null): Promise<Response> => {
    let lastError: any = null;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (callerSignal?.aborted) {
        throw new DOMException('The operation was aborted.', 'AbortError');
      }
      try {
        const res = await makeSingleAttempt(token);
        if (attempt < maxRetries && TRANSIENT_STATUS_CODES.has(res.status)) {
          const delay = 1000 * Math.pow(2, attempt) + Math.floor(Math.random() * 300);
          console.warn(`[API] Transient HTTP ${res.status} on ${method} ${url}, retrying in ${delay}ms (${attempt + 1}/${maxRetries})...`);
          await sleep(delay);
          continue;
        }
        return res;
      } catch (err: any) {
        lastError = err;
        if (callerSignal?.aborted || attempt >= maxRetries || !isNetworkFailure(err)) {
          if (isNetworkFailure(err) && !isAbortOrTimeoutError(err)) {
            throw new Error('Network connection is unstable or unreachable. Please check your internet and try again.');
          }
          throw err;
        }
        const delay = 1000 * Math.pow(2, attempt) + Math.floor(Math.random() * 300);
        console.warn(`[API] Network error on ${method} ${url}, retrying in ${delay}ms (${attempt + 1}/${maxRetries}):`, err?.message || err);
        await sleep(delay);
      }
    }
    throw lastError;
  };

  const token = await getAuthToken();
  console.log(`[API] ${method} ${url}`, token ? '(token)' : '(no token)');

  let response = await makeRequestWithRetry(token);

  // On 401: force a live server session refresh and retry once
  if (response.status === 401) {
    console.warn(`[API] 401 on ${url} — forcing live session refresh...`);
    const freshToken = await getAuthToken(true); // force = true → bypasses cache, hits server
    if (freshToken) {
      response = await makeRequestWithRetry(freshToken);
    }
  }

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    let detail = errorData.message || errorData.error || `API error: ${response.status} ${response.statusText}`;
    if (errorData.details) {
      detail += ` | Details: ${errorData.details}`;
    }
    const message = errorData.error && errorData.message && errorData.error !== errorData.message
      ? `${errorData.error}: ${errorData.message}${errorData.details ? ` | Details: ${errorData.details}` : ''}`
      : detail;
    console.error(`[API] Error ${response.status} on ${method} ${url}:`, message);
    throw new Error(message);
  }

  return response;
}
