import { extractOutreachContext } from './outreach-extract';

/**
 * Shows a small "match %" badge on job pages (LinkedIn, Naukri, Indeed, Internshala...).
 * The page text is sent only to the user's own JobSpirit account, and only when they are signed in.
 * Nothing is stored, and the badge never touches the page's own elements (it lives in a shadow root).
 */

interface QuickMatch {
  matchScore: number;
  confidence: string;
  reasons: Array<{ tone: 'good' | 'warn' | 'bad'; text: string }>;
  missingSkills: string[];
  excludedReason: string | null;
  scam: 'NONE' | 'LOW' | 'HIGH';
  eligibility: string;
}

const HOST_ID = 'applyjobs-overlay-host';
/** The page must be still for this long before it is read (one read lays the whole page out, so reads are rationed). */
const QUIET_MS = 350;
/** A page that never goes still is read anyway after this long. */
const MAX_WAIT_MS = 2000;
/** Shortest gap between two reads of the same address, and how long after opening it the page is worth watching. */
const MIN_READ_GAP_MS = 1500;
const WATCH_MS = 20_000;

let lastKey = '';
let lastJobText = '';

function ensureHost(): ShadowRoot {
  let host = document.getElementById(HOST_ID);
  if (!host) {
    host = document.createElement('div');
    host.id = HOST_ID;
    host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483646;';
    document.documentElement.appendChild(host);
    host.attachShadow({ mode: 'open' });
  }
  return host.shadowRoot as ShadowRoot;
}

const toneColor = { good: '#059669', warn: '#d97706', bad: '#dc2626' } as const;

function render(m: QuickMatch) {
  const root = ensureHost();
  const color = m.excludedReason ? '#dc2626' : m.matchScore >= 75 ? '#059669' : m.matchScore >= 50 ? '#d97706' : '#dc2626';
  root.replaceChildren();
  const style = document.createElement('style');
  style.textContent = `
    .box{font:13px/1.4 system-ui,sans-serif;background:#fff;color:#111827;border:1px solid #e5e7eb;border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.15);width:260px;overflow:hidden}
    .head{display:flex;align-items:center;justify-content:space-between;padding:10px 12px;cursor:pointer;background:${color};color:#fff;font-weight:600}
    .body{padding:10px 12px;display:none}
    .box.open .body{display:block}
    ul{margin:0;padding:0;list-style:none}
    li{margin:4px 0}
    .note{color:#6b7280;font-size:11px;margin-top:6px}
    button{all:unset;cursor:pointer;font-size:11px;opacity:.9}
  `;
  const box = document.createElement('div');
  box.className = 'box';
  const head = document.createElement('div');
  head.className = 'head';
  head.setAttribute('role', 'button');
  head.setAttribute('tabindex', '0');
  head.setAttribute('aria-expanded', 'false');
  const title = document.createElement('span');
  title.textContent = m.excludedReason ? 'Not a fit' : `JobSpirit match ${m.matchScore}%`;
  const close = document.createElement('button');
  close.textContent = '✕';
  close.setAttribute('aria-label', 'Hide match badge');
  close.addEventListener('click', (e) => {
    e.stopPropagation();
    document.getElementById(HOST_ID)?.remove();
  });
  head.append(title, close);
  const toggle = () => {
    const open = box.classList.toggle('open');
    head.setAttribute('aria-expanded', String(open));
  };
  head.addEventListener('click', toggle);
  head.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggle();
    }
  });

  const body = document.createElement('div');
  body.className = 'body';
  const ul = document.createElement('ul');
  const lines = [
    ...(m.excludedReason ? [{ tone: 'bad' as const, text: m.excludedReason }] : []),
    ...(m.scam !== 'NONE' ? [{ tone: 'bad' as const, text: 'Scam warning: do not pay any fee or share bank details' }] : []),
    ...(m.eligibility === 'NOT_ELIGIBLE' ? [{ tone: 'bad' as const, text: 'You may not meet the eligibility rules' }] : []),
    ...m.reasons,
  ];
  for (const r of lines.slice(0, 7)) {
    const li = document.createElement('li');
    li.style.color = toneColor[r.tone];
    li.textContent = `${r.tone === 'good' ? '✔' : r.tone === 'bad' ? '✖' : '!'} ${r.text}`;
    ul.appendChild(li);
  }
  body.appendChild(ul);
  if (m.confidence === 'LOW') {
    const n = document.createElement('div');
    n.className = 'note';
    n.textContent = 'Low confidence: the job text was short.';
    body.appendChild(n);
  }
  box.append(head, body);
  root.append(style, box);
}

function readJob(): { title: string; company: string; description: string; location?: string } | null {
  const ctx = extractOutreachContext(document, location);
  const title = ctx.roleTitle || document.querySelector('h1')?.textContent?.trim() || '';
  const description = (ctx.kind === 'JD' ? ctx.text : '') || '';
  if (title.length < 2 || description.length < 120) return null;
  return { title: title.slice(0, 200), company: (ctx.company || document.title.split(/[|\-–]/).pop() || 'Company').trim().slice(0, 200), description: description.slice(0, 20000) };
}

let signedIn = false;
let href = location.href;
let openedAt = performance.now();
let pendingSince = 0;
let lastReadAt = -Infinity;
let staleJobText = '';
let quietTimer: number | undefined;
let endTimer: number | undefined;
let pollId: number | undefined;
let watching = false;

const observer = new MutationObserver(() => schedule());

function read() {
  quietTimer = undefined;
  pendingSince = 0;
  if (!alive() || !signedIn) return;
  lastReadAt = performance.now();
  const job = readJob();
  if (!job) return;
  const jobText = `${job.title}|${job.description.length}`;
  // Single-page sites change the address first and the job panel later: do not score the previous job again.
  if (jobText === staleJobText && performance.now() - openedAt < 4000) {
    schedule();
    return;
  }
  const key = `${href}|${jobText}`;
  if (key === lastKey) return;
  lastKey = key;
  lastJobText = jobText;
  chrome.runtime.sendMessage({ type: 'QUICK_MATCH', job }, (res: { ok: boolean; data?: QuickMatch } | undefined) => {
    // The person may have moved to another job (or signed out) while this one was being scored.
    if (chrome.runtime.lastError || !res?.ok || !res.data || key !== lastKey || !signedIn) return;
    render(res.data);
  });
}

function schedule() {
  if (!watching) return;
  const now = performance.now();
  pendingSince ||= now;
  const wait = Math.max(Math.min(QUIET_MS, pendingSince + MAX_WAIT_MS - now), lastReadAt + MIN_READ_GAP_MS - now, 0);
  window.clearTimeout(quietTimer);
  quietTimer = window.setTimeout(() => window.requestIdleCallback(read, { timeout: 500 }), wait);
}

function stopWatching() {
  watching = false;
  observer.disconnect();
  window.clearTimeout(quietTimer);
  window.clearTimeout(endTimer);
}

/** Watches the page for a while after an address opens; a settled page then costs nothing until the address changes. */
function watch() {
  stopWatching();
  if (!signedIn || location.pathname === '/') return; // a site's front page is never one job
  watching = true;
  openedAt = performance.now();
  pendingSince = 0;
  lastReadAt = -Infinity;
  if (document.body) observer.observe(document.body, { childList: true, subtree: true });
  endTimer = window.setTimeout(stopWatching, WATCH_MS);
  schedule();
}

function onAddressChange() {
  if (!alive() || location.href === href) return;
  href = location.href;
  document.getElementById(HOST_ID)?.remove();
  staleJobText = lastJobText;
  lastKey = '';
  watch();
}

function onStorageChange(changes: Record<string, chrome.storage.StorageChange>, area: string) {
  if (area !== 'local' || !changes.accessToken) return;
  const was = signedIn;
  signedIn = Boolean(changes.accessToken.newValue);
  if (signedIn === was) return; // routine token renewal
  document.getElementById(HOST_ID)?.remove();
  lastKey = '';
  staleJobText = '';
  watch();
}

const navigationApi = (window as unknown as { navigation?: EventTarget }).navigation;

/** False once the extension was reloaded or removed: this copy of the script then takes itself out of the page. */
function alive(): boolean {
  if (chrome.runtime?.id) return true;
  stopWatching();
  window.clearInterval(pollId);
  navigationApi?.removeEventListener('currententrychange', onAddressChange);
  return false;
}

chrome.storage.onChanged.addListener(onStorageChange);
if (navigationApi) navigationApi.addEventListener('currententrychange', onAddressChange);
else pollId = window.setInterval(onAddressChange, 1500);

chrome.storage.local.get('accessToken').then(
  (stored) => {
    signedIn = Boolean(stored.accessToken);
    watch();
  },
  () => undefined,
);
