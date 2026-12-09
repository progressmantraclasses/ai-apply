import type { AuthTokensResponse } from '@applypilot/shared-types';

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';

const ADMIN_ACCESS_KEY = 'applypilot_admin_access_token';
const ADMIN_REFRESH_KEY = 'applypilot_admin_refresh_token';

export function getAdminTokens() {
  if (typeof window === 'undefined') return { accessToken: null, refreshToken: null };
  return {
    accessToken: localStorage.getItem(ADMIN_ACCESS_KEY),
    refreshToken: localStorage.getItem(ADMIN_REFRESH_KEY),
  };
}

export function setAdminTokens(accessToken: string, refreshToken: string) {
  if (typeof window === 'undefined') return;
  localStorage.setItem(ADMIN_ACCESS_KEY, accessToken);
  localStorage.setItem(ADMIN_REFRESH_KEY, refreshToken);
}

export function clearAdminTokens() {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(ADMIN_ACCESS_KEY);
  localStorage.removeItem(ADMIN_REFRESH_KEY);
}

export class AdminApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function refreshAdminToken(): Promise<string | null> {
  const { refreshToken } = getAdminTokens();
  if (!refreshToken) return null;
  try {
    const res = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
    if (!res.ok) {
      clearAdminTokens();
      return null;
    }
    const data = (await res.json()) as AuthTokensResponse;
    setAdminTokens(data.accessToken, data.refreshToken);
    return data.accessToken;
  } catch {
    return null;
  }
}

export async function adminFetch<T>(
  path: string,
  options: RequestInit & { skipAuth?: boolean } = {},
): Promise<T> {
  const { skipAuth, headers, ...rest } = options;
  const reqHeaders = new Headers(headers);
  if (!reqHeaders.has('Content-Type') && !(rest.body instanceof FormData)) {
    reqHeaders.set('Content-Type', 'application/json');
  }

  if (!skipAuth) {
    const { accessToken } = getAdminTokens();
    if (accessToken) {
      reqHeaders.set('Authorization', `Bearer ${accessToken}`);
    }
  }

  let res = await fetch(`${API_BASE}${path}`, { ...rest, headers: reqHeaders });

  if (res.status === 401 && !skipAuth) {
    const renewed = await refreshAdminToken();
    if (renewed) {
      reqHeaders.set('Authorization', `Bearer ${renewed}`);
      res = await fetch(`${API_BASE}${path}`, { ...rest, headers: reqHeaders });
    }
  }

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const errJson = (await res.json()) as { message?: string | string[] };
      if (Array.isArray(errJson.message)) message = errJson.message.join(', ');
      else if (errJson.message) message = errJson.message;
    } catch {
      // ignore parse failure
    }
    throw new AdminApiError(res.status, message);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}
