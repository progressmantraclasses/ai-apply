import { BadRequestException } from '@nestjs/common';
import { lookup } from 'dns/promises';
import { isIP } from 'net';

/* ------------------------------------------------------------------ secrets */

const DEV_JWT_SECRET = 'applypilot_dev_access_secret_change_me';

/**
 * The JWT signing secret. In production a missing / default / short secret is a startup error: running with the
 * public dev default would let anyone mint admin tokens.
 */
export function jwtAccessSecret(): string {
  const secret = process.env.JWT_ACCESS_SECRET;
  if (process.env.NODE_ENV === 'production') {
    if (!secret || secret === DEV_JWT_SECRET || secret.length < 32) {
      throw new Error('JWT_ACCESS_SECRET must be set to a random value of at least 32 characters in production.');
    }
    return secret;
  }
  return secret || DEV_JWT_SECRET;
}

/* --------------------------------------------------------------------- SSRF */

const BLOCKED_HOSTNAMES = /^(localhost|.*\.localhost|.*\.local|.*\.internal|.*\.lan|metadata\.google\.internal)$/i;

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

const V4_BLOCKS: Array<[string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local + cloud metadata
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved
];

export function isPrivateAddress(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) {
    const n = ipv4ToInt(ip);
    return V4_BLOCKS.some(([base, bits]) => {
      const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
      return (n & mask) === (ipv4ToInt(base) & mask);
    });
  }
  if (version === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]);
    return /^(fc|fd|fe[89ab]|ff)/.test(lower); // unique-local, link-local, multicast
  }
  return true; // not an IP at all: treat as unsafe
}

/**
 * Throws unless `raw` is a public http(s) URL: no credentials, standard ports, and a host that resolves only to
 * public addresses. Guards every place the server fetches a URL that a user or admin typed (SSRF).
 */
export async function assertPublicHttpUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BadRequestException('Invalid URL.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new BadRequestException('Only http(s) URLs are allowed.');
  if (url.username || url.password) throw new BadRequestException('URLs with credentials are not allowed.');
  if (url.port && !['80', '443', '8080', '8443'].includes(url.port)) throw new BadRequestException('This URL port is not allowed.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (BLOCKED_HOSTNAMES.test(host)) throw new BadRequestException('This host is not allowed.');
  if (isIP(host)) {
    if (isPrivateAddress(host)) throw new BadRequestException('Private network addresses are not allowed.');
    return url;
  }
  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(host, { all: true });
  } catch {
    throw new BadRequestException('Could not resolve this host.');
  }
  if (!addresses.length || addresses.some((a) => isPrivateAddress(a.address))) {
    throw new BadRequestException('This host resolves to a private network address.');
  }
  return url;
}

/**
 * fetch() for untrusted URLs: validates the target and every redirect hop, and refuses oversized bodies.
 * Returns the final Response (body already size-checked via content-length where the server sends it).
 */
export async function safeFetch(
  rawUrl: string,
  init: RequestInit = {},
  opts: { maxRedirects?: number; maxBytes?: number } = {},
): Promise<Response> {
  const maxRedirects = opts.maxRedirects ?? 4;
  const maxBytes = opts.maxBytes ?? 3 * 1024 * 1024;
  let current = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const url = await assertPublicHttpUrl(current);
    const res = await fetch(url, { ...init, redirect: 'manual' });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      current = new URL(res.headers.get('location') as string, url).toString();
      continue;
    }
    const len = Number(res.headers.get('content-length') || 0);
    if (len > maxBytes) throw new BadRequestException('The page is too large to import.');
    return res;
  }
  throw new BadRequestException('Too many redirects.');
}

/* ----------------------------------------------------------- input hygiene */

/** Control / zero-width / bidi-override characters have no place in user text and are used to hide payloads. */
export function stripUnsafeChars(input: string): string {
  return input
    .normalize('NFKC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '')
    .replace(/[​-‏‪-‮⁠-⁤﻿]/g, '');
}

/** Rejects CR/LF so a value can never smuggle extra email headers. */
export function assertNoLineBreaks(value: string, field: string): string {
  if (/[\r\n]/.test(value)) throw new BadRequestException(`${field} must be a single line.`);
  return value;
}

/**
 * Synchronous check for a user-supplied API base URL (custom OpenAI-compatible endpoint): https only, no
 * credentials, no localhost / internal / private-IP hosts. Stops a stored URL from turning the server into a proxy
 * for internal services. (DNS is additionally checked with assertPublicHttpUrl where the call is async.)
 */
export function isSafeProviderBaseUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password) return false;
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (BLOCKED_HOSTNAMES.test(host)) return false;
    if (isIP(host) && isPrivateAddress(host)) return false;
    return true;
  } catch {
    return false;
  }
}
