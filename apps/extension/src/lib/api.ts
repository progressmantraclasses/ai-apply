import type { AuthTokensResponse } from '@applypilot/shared-types';

export const API_BASE = (process.env.VITE_API_URL || 'http://localhost:4000/api/v1').replace(/\/+$/, '');

export async function getTokens(): Promise<{ accessToken?: string; refreshToken?: string }> {
  return chrome.storage.local.get(['accessToken', 'refreshToken']);
}

export async function saveTokens(accessToken: string, refreshToken: string): Promise<void> {
  await chrome.storage.local.set({ accessToken, refreshToken });
}

export async function clearTokens(): Promise<void> {
  await chrome.storage.local.remove([
    'accessToken',
    'refreshToken',
    'outreachLastDrafts',
    'outreachReadChat',
    'applypilotBatchState',
    'discovery:jobs',
    'discovery:status',
  ]);
}

let refreshInFlight: Promise<string | null> | null = null;

/**
 * Single-flight token refresh so parallel popup/background requests do not race
 * with rotating refresh tokens and accidentally invalidate the active session.
 */
export async function refreshAccessToken(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    const { refreshToken } = await getTokens();
    if (!refreshToken) return null;

    const refreshRes = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-ApplyPilot-Client': 'extension',
      },
      body: JSON.stringify({ refreshToken }),
    }).catch(() => null);

    if (refreshRes?.ok) {
      const tokens = (await refreshRes.json()) as AuthTokensResponse;
      await saveTokens(tokens.accessToken, tokens.refreshToken);
      return tokens.accessToken;
    }

    await clearTokens();
    return null;
  })().finally(() => {
    refreshInFlight = null;
  });

  return refreshInFlight;
}

export async function extensionFetchRaw(
  path: string,
  options: RequestInit & { skipAuth?: boolean } = {},
): Promise<Response> {
  const { accessToken } = await getTokens();
  const headers = new Headers(options.headers);
  headers.set('X-ApplyPilot-Client', 'extension');
  if (!options.skipAuth && accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }

  let res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  if (res.status === 401 && !options.skipAuth) {
    const nextToken = await refreshAccessToken();
    if (nextToken) {
      headers.set('Authorization', `Bearer ${nextToken}`);
      res = await fetch(`${API_BASE}${path}`, { ...options, headers });
    }
  }
  return res;
}

export async function extensionApi<T>(
  path: string,
  options: RequestInit & { skipAuth?: boolean } = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await extensionFetchRaw(path, { ...options, headers });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body?.message || `API Error (${res.status})`);
  }
  return res.json() as Promise<T>;
}

export async function logoutSession(): Promise<void> {
  try {
    const { refreshToken } = await getTokens();
    if (refreshToken) {
      await fetch(`${API_BASE}/auth/logout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-ApplyPilot-Client': 'extension',
        },
        body: JSON.stringify({ refreshToken }),
      }).catch(() => undefined);
    }
  } finally {
    await clearTokens();
  }
}
