import { extractOutreachContext } from './outreach-extract';

/**
 * Shows a small "match %" badge on job pages (LinkedIn, Naukri, Indeed, Internshala...).
 * The page text is sent only to the user's own ApplyJobs account, and only when they are signed in.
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
let lastKey = '';
let timer: number | undefined;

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
  title.textContent = m.excludedReason ? 'Not a fit' : `ApplyJobs match ${m.matchScore}%`;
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

async function check() {
  if (!chrome.runtime?.id) {
    cleanup();
    return;
  }
  const stored = await chrome.storage.local.get('accessToken').catch(() => null);
  if (!stored?.accessToken) return;
  const job = readJob();
  if (!job) return;
  const key = `${location.href}|${job.title}|${job.description.length}`;
  if (key === lastKey) return;
  lastKey = key;
  chrome.runtime.sendMessage({ type: 'QUICK_MATCH', job }, (res: { ok: boolean; data?: QuickMatch } | undefined) => {
    if (chrome.runtime.lastError || !res?.ok || !res.data) return;
    render(res.data);
  });
}

function schedule() {
  if (!chrome.runtime?.id) {
    cleanup();
    return;
  }
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void check(), 1200);
}

let lastHref = location.href;
const urlPollId = window.setInterval(() => {
  if (!chrome.runtime?.id) {
    cleanup();
    return;
  }
  if (location.href !== lastHref) {
    lastHref = location.href;
    document.getElementById(HOST_ID)?.remove();
    lastKey = '';
    schedule();
  }
}, 1500);

const observer = new MutationObserver((mutations) => {
  if (mutations.every((m) => (m.target as Element)?.id === HOST_ID)) return;
  schedule();
});

function cleanup() {
  window.clearTimeout(timer);
  window.clearInterval(urlPollId);
  observer.disconnect();
}

schedule();
if (document.body) {
  observer.observe(document.body, { childList: true, subtree: true });
}
