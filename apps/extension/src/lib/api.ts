import type { AuthTokensResponse } from '@applypilot/shared-types';

const API_BASE = process.env.VITE_API_URL || 'http://localhost:4000/api/v1';

export async function getTokens(): Promise<{ accessToken?: string; refreshToken?: string }> {
  return chrome.storage.local.get(['accessToken', 'refreshToken']);
}

export async function saveTokens(accessToken: string, refreshToken: string): Promise<void> {
  await chrome.storage.local.set({ accessToken, refreshToken });
}

export async function clearTokens(): Promise<void> {
  await chrome.storage.local.remove(['accessToken', 'refreshToken']);
}

export async function extensionApi<T>(
  path: string,
  options: RequestInit & { skipAuth?: boolean } = {},
): Promise<T> {
  const { accessToken, refreshToken } = await getTokens();
  const headers = new Headers(options.headers);
  headers.set('X-ApplyPilot-Client', 'extension');
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (!options.skipAuth && accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }

  let res = await fetch(`${API_BASE}${path}`, { ...options, headers });

  if (res.status === 401 && !options.skipAuth && refreshToken) {
    const refreshRes = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
    if (refreshRes.ok) {
      const tokens = (await refreshRes.json()) as AuthTokensResponse;
      await saveTokens(tokens.accessToken, tokens.refreshToken);
      headers.set('Authorization', `Bearer ${tokens.accessToken}`);
      res = await fetch(`${API_BASE}${path}`, { ...options, headers });
    } else {
      await clearTokens();
    }
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body?.message || `API Error (${res.status})`);
  }

  return res.json() as Promise<T>;
}
