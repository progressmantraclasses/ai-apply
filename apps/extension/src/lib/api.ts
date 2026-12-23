import type {
  AuthTokensResponse,
  AutofillQuotaDto,
  CandidateProfileDto,
  ResumeDto,
  TailorQuotaDto,
  UserSettingsDto,
  UserSummary,
} from '@applypilot/shared-types';

export const API_BASE = (process.env.VITE_API_URL || 'http://localhost:4000/api/v1').replace(/\/+$/, '');

type ApiOptions = RequestInit & { skipAuth?: boolean; timeoutMs?: number };

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export async function getTokens(): Promise<{ accessToken?: string; refreshToken?: string }> {
  return chrome.storage.local.get(['accessToken', 'refreshToken']);
}

function jwtPayload(token?: unknown): { sub?: string; exp?: number } {
  if (typeof token !== 'string' || !token.includes('.')) return {};
  try {
    return JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) ?? {};
  } catch {
    return {};
  }
}

/** User id inside an access token (null when it cannot be read). */
export function tokenUserId(token?: unknown): string | null {
  return jwtPayload(token).sub ?? null;
}

export async function saveTokens(accessToken: string, refreshToken: string): Promise<void> {
  const previous = (await getTokens()).accessToken;
  if (previous && tokenUserId(previous) !== tokenUserId(accessToken)) await clearUserData();
  await chrome.storage.local.set({ accessToken, refreshToken });
}

/** Everything stored for the signed-in person, except the tokens themselves. */
async function clearUserData(): Promise<void> {
  await Promise.all([
    chrome.storage.session.remove(WORKSPACE_KEY).catch(() => undefined),
    chrome.storage.local.remove([
      'outreachLastDrafts',
      'outreachReadChat',
      'applypilotBatchState',
      'discovery:jobs',
      'discovery:status',
    ]),
  ]);
}

export async function clearTokens(): Promise<void> {
  await Promise.all([chrome.storage.local.remove(['accessToken', 'refreshToken']), clearUserData()]);
}

// ---------- workspace cache ------------------------------------------------------------------------------------------

export interface Workspace {
  user: UserSummary;
  settings: UserSettingsDto | null;
  profiles: CandidateProfileDto[];
  resumes: ResumeDto[];
  tailorQuota: TailorQuotaDto | null;
  autofillQuota: AutofillQuotaDto | null;
}

const WORKSPACE_KEY = 'applyjobs:workspace';

/**
 * Last known workspace, used only to paint the popup at once while fresh data loads. It holds personal details, so it
 * lives in storage.session: in memory, invisible to content scripts and gone when the browser closes. The entry is
 * tagged with the user id and ignored unless it matches the current token.
 */
export async function readCachedWorkspace(): Promise<Workspace | null> {
  try {
    const [{ accessToken }, stored] = await Promise.all([getTokens(), chrome.storage.session.get(WORKSPACE_KEY)]);
    const entry = stored[WORKSPACE_KEY] as { userId: string; data: Workspace } | undefined;
    return entry && accessToken && entry.userId === tokenUserId(accessToken) ? entry.data : null;
  } catch {
    return null;
  }
}

export async function writeCachedWorkspace(data: Workspace): Promise<void> {
  try {
    const { accessToken } = await getTokens();
    if (!accessToken || tokenUserId(accessToken) !== data.user.id) return;
    await chrome.storage.session.set({ [WORKSPACE_KEY]: { userId: data.user.id, data } });
  } catch {
    // Over quota or unavailable: the popup just loads from the network next time.
  }
}

// ---------- requests -------------------------------------------------------------------------------------------------

/** Routes that wait for an AI model (or fetch another site) and so may honestly take a long time. */
const SLOW_ROUTE =
  /^\/(ai\/(fill-form|generate-answer)|resumes\/[^/]+\/(tailor|parse)|outreach\/|matching\/|career\/|auto-apply\/|jobs\/import-url)/;

function defaultTimeout(path: string, method: string): number {
  if (path.startsWith('/ai/select-option')) return 15_000;
  if (method !== 'GET' && SLOW_ROUTE.test(path)) return 120_000;
  return method === 'GET' ? 15_000 : 30_000;
}

async function timedFetch(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  try {
    return await fetch(url, { ...init, signal });
  } catch (err) {
    if (timeout.aborted && !init.signal?.aborted) {
      throw new ApiError(`The server took longer than ${Math.round(timeoutMs / 1000)}s to answer. Please try again.`, 408);
    }
    throw err;
  }
}

let refreshInFlight: Promise<string | null> | null = null;
/** Set when a brand-new token already looks expired: the computer's clock is wrong, so local expiry is meaningless. */
let clockIsWrong = false;

const looksExpired = (token?: string) => {
  const { exp } = jwtPayload(token);
  return Boolean(exp && exp * 1000 <= Date.now());
};

/**
 * Refreshes the session once, however many requests failed together. The popup and the service worker are separate
 * contexts sharing one rotating refresh token, and the server signs the user out everywhere when a token is used
 * twice, so the refresh also takes a lock that both contexts see and then re-reads the stored tokens.
 *
 * Returns null when there is no usable session. Tokens are deleted only when the server rejects them, not when it is
 * unreachable or failing.
 */
export async function refreshAccessToken(failedToken?: string): Promise<string | null> {
  refreshInFlight ??= (async () =>
    navigator.locks.request('applyjobs-token-refresh', () => refreshStoredTokens(failedToken)))().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

async function refreshStoredTokens(failedToken?: string): Promise<string | null> {
  const { accessToken, refreshToken } = await getTokens();
  if (failedToken && accessToken && accessToken !== failedToken) {
    // Someone else already refreshed; never retry one person's request with another person's token.
    return tokenUserId(accessToken) === tokenUserId(failedToken) ? accessToken : null;
  }
  if (!refreshToken) return null;

  const res = await timedFetch(
    `${API_BASE}/auth/refresh`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ApplyPilot-Client': 'extension' },
      body: JSON.stringify({ refreshToken }),
    },
    15_000,
  );
  const current = (await getTokens()).refreshToken;
  if (res.ok) {
    const tokens = (await res.json()) as AuthTokensResponse;
    if (current !== refreshToken) return null; // signed out or switched account meanwhile
    clockIsWrong = looksExpired(tokens.accessToken);
    await saveTokens(tokens.accessToken, tokens.refreshToken);
    return tokens.accessToken;
  }
  if (res.status !== 400 && res.status !== 401 && res.status !== 403) {
    throw new ApiError(`Could not renew your session (${res.status}). Please try again.`, res.status);
  }
  if (current === refreshToken) await clearTokens();
  return null;
}

export async function extensionFetchRaw(path: string, options: ApiOptions = {}): Promise<Response> {
  const { skipAuth, timeoutMs, ...init } = options;
  const limit = timeoutMs ?? defaultTimeout(path, (init.method ?? 'GET').toUpperCase());
  const headers = new Headers(init.headers);
  headers.set('X-ApplyPilot-Client', 'extension');

  let token: string | undefined;
  if (!skipAuth) {
    token = (await getTokens()).accessToken;
    // Already expired: refresh first instead of spending a round trip on a certain 401.
    if (!clockIsWrong && looksExpired(token)) token = (await refreshAccessToken(token)) ?? undefined;
    if (token) headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await timedFetch(`${API_BASE}${path}`, { ...init, headers }, limit);
  if (res.status !== 401 || skipAuth || !token) return res;

  const nextToken = await refreshAccessToken(token);
  if (!nextToken) return res;
  headers.set('Authorization', `Bearer ${nextToken}`);
  return timedFetch(`${API_BASE}${path}`, { ...init, headers }, limit);
}

const getsInFlight = new Map<string, Promise<unknown>>();

export async function extensionApi<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const isGet = (options.method ?? 'GET').toUpperCase() === 'GET';
  if (!isGet || options.signal || options.skipAuth) return requestJson<T>(path, options);

  // Identical reads that overlap share one request. The key holds the user id so accounts never share a response.
  const key = `${tokenUserId((await getTokens()).accessToken)}|${path}`;
  const running = getsInFlight.get(key);
  if (running) return running as Promise<T>;
  const request = requestJson<T>(path, options).finally(() => getsInFlight.delete(key));
  getsInFlight.set(key, request);
  return request;
}

async function requestJson<T>(path: string, options: ApiOptions): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await extensionFetchRaw(path, { ...options, headers });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(body?.message || `API Error (${res.status})`, res.status);
  }
  return res.json() as Promise<T>;
}

/** Signs out locally at once; revoking the session on the server continues even if the popup closes. */
export async function logoutSession(): Promise<void> {
  const { accessToken, refreshToken } = await getTokens();
  await clearTokens();
  if (!refreshToken || !accessToken) return;
  void fetch(`${API_BASE}/auth/logout`, {
    method: 'POST',
    keepalive: true,
    headers: {
      'Content-Type': 'application/json',
      'X-ApplyPilot-Client': 'extension',
      Authorization: `Bearer ${accessToken}`, // the route is authenticated: without this the session was never revoked
    },
    body: JSON.stringify({ refreshToken }),
  }).catch(() => undefined);
}
