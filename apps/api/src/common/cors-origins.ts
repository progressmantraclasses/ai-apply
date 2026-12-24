/** The live web app. Always allowed, so a stale CORS_ORIGIN on the host cannot lock every user out of sign-in. */
export const LIVE_WEB_ORIGIN = 'https://jobspirit.shivamtiwari.me';

const LOCAL_ORIGINS = ['http://localhost:3000', 'http://localhost:3001', 'http://127.0.0.1:3000', 'http://127.0.0.1:3001'];

/** Browser origins that may call the API: CORS_ORIGIN (local ports when unset) plus the web app itself. */
export function allowedWebOrigins(corsOrigin = process.env.CORS_ORIGIN): string[] {
  const listed = (corsOrigin || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  return [...new Set([...(listed.length ? listed : LOCAL_ORIGINS), LIVE_WEB_ORIGIN])];
}
