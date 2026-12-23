/**
 * Works out WHO the user is chatting with on LinkedIn, without them typing the name.
 * Strategy (robust to LinkedIn re-skinning class names, and to shadow DOM):
 *   1. find the message box the user is working in (focused > last visible)
 *   2. walk up from it to the chat container and read the header name / profile link
 *   3. last messages are read ONLY when readMessages === true (user opted in)
 *   4. fall back to the profile page, then to "unknown" (never throws)
 */
import { ancestors, deepQueryAll, isVisibleEl } from './dom-deep';
import { queryIn, searchRoots } from './linkedin-dom';

export interface ChatMessage {
  from: 'me' | 'them';
  text: string;
}
export interface ChatContext {
  source: 'chat' | 'profile' | 'none';
  recruiterName?: string;
  linkedinUrl?: string;
  messages: ChatMessage[];
  /** Where a draft would be typed right now. Read without clicking anything. */
  compose?: { stage: 'message' | 'connect-note'; noteMax?: number };
}

const clean = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').trim();

const COMPOSER_SELECTORS = [
  '.msg-form__contenteditable[contenteditable="true"]',
  '.msg-form [contenteditable="true"]',
  'div[role="textbox"][contenteditable="true"]',
  '[contenteditable="true"][aria-label*="message" i]',
  '[contenteditable="true"][aria-label*="write" i]',
  '[contenteditable="true"][data-placeholder*="message" i]',
];

const NAME_SELECTORS = [
  '.msg-overlay-bubble-header__title',
  '.msg-entity-lockup__entity-title',
  '.msg-thread__link-to-profile',
  '.msg-overlay-conversation-bubble__header h2',
  '.msg-title-bar h2',
  '[class*="conversation-bubble-header"] h2',
  '[class*="entity-lockup"] [class*="title"]',
  'header h2',
  'h2',
  'h1',
];

export function profileUrl(href: string | null | undefined): string | undefined {
  if (!href) return undefined;
  try {
    const m = new URL(href, 'https://www.linkedin.com').pathname.match(/^\/in\/[^/]+/);
    return m ? `https://www.linkedin.com${m[0]}` : undefined;
  } catch {
    return undefined;
  }
}

/** "View Rohit Sharma's profile" / "Rohit Sharma Status is online" / "Rohit Sharma · 1st" -> "Rohit Sharma" */
export function cleanPersonName(raw: string | null | undefined): string {
  let t = (raw || '').split(/\n/)[0] || '';
  t = clean(t)
    .replace(/^(open|view)\s+/i, '')
    .replace(/[’']s\s+(profile|conversation).*$/i, '')
    .replace(/\s+status is\s+.*$/i, '')
    .replace(/\s*[·•|]\s*.*$/, '')
    .replace(/\s+\((he|she|they)\/.*\)$/i, '')
    .replace(/^messaging overlay conversation with\s+/i, '')
    .replace(/^conversation with\s+/i, '');
  return t.length >= 2 && t.length <= 80 && !/^(messaging|new message|linkedin|home|notifications)$/i.test(t) ? t : '';
}

function pickComposer(doc: Document): HTMLElement | null {
  const uniq = queryIn<HTMLElement>(searchRoots(doc), COMPOSER_SELECTORS.join(', ')).filter(isVisibleEl);
  if (!uniq.length) return null;
  const active = doc.activeElement;
  const focused = uniq.find((el) => el === active || el.contains(active));
  return focused ?? uniq[uniq.length - 1];
}

function nameFromContainer(container: Element): { name: string; url?: string } {
  const roots = searchRoots(container);
  for (const sel of NAME_SELECTORS) {
    const els = queryIn<HTMLElement>(roots, sel).filter(isVisibleEl);
    for (const el of els) {
      const name = cleanPersonName(el.innerText || el.textContent);
      if (name) {
        const link = el.closest('a') ?? el.querySelector('a') ?? deepQueryAll<HTMLAnchorElement>(container, 'a[href*="/in/"]')[0];
        return { name, url: profileUrl(link?.getAttribute('href')) };
      }
    }
  }
  // profile link text / aria-label ("View Rohit's profile") / avatar alt
  for (const a of deepQueryAll<HTMLAnchorElement>(container, 'a[href*="/in/"]')) {
    const name = cleanPersonName(a.getAttribute('aria-label') || a.innerText || a.textContent);
    if (name) return { name, url: profileUrl(a.getAttribute('href')) };
  }
  for (const img of deepQueryAll<HTMLImageElement>(container, 'img[alt]')) {
    const alt = clean(img.alt);
    if (alt && !/^(photo|image|logo|profile)/i.test(alt)) {
      const name = cleanPersonName(alt.replace(/^(photo of|profile photo of)\s+/i, ''));
      if (name) return { name };
    }
  }
  const aria = container.getAttribute('aria-label');
  const fromAria = cleanPersonName(aria);
  return fromAria ? { name: fromAria } : { name: '' };
}

function readMessagesIn(container: Element, recruiterName: string | undefined, max: number): ChatMessage[] {
  const bodies = deepQueryAll<HTMLElement>(
    container,
    '.msg-s-event-listitem__body, [class*="event-listitem__body"], [class*="message-body"]',
  );
  const first = (recruiterName || '').toLowerCase().split(' ')[0];
  const out: ChatMessage[] = [];
  let lastSender = '';
  for (const el of bodies) {
    const text = clean(el.innerText || el.textContent);
    if (!text) continue;
    const item = el.closest('[class*="event-listitem"]') as HTMLElement | null;
    const group = el.closest('[class*="message-group"]') as HTMLElement | null;
    const gname = clean(group?.querySelector<HTMLElement>('[class*="message-group__name"], [class*="profile-link"]')?.innerText);
    if (gname) lastSender = gname;
    const other = item?.className.includes('--other') || group?.className.includes('--other');
    const mine = item?.className.includes('--self') || group?.className.includes('--self');
    const nameMatch = Boolean(first) && lastSender.toLowerCase().includes(first);
    out.push({ from: other || (!mine && nameMatch) ? 'them' : 'me', text: text.slice(0, 1200) });
  }
  // de-dupe (LinkedIn can match nested nodes) and keep the newest
  const dedup = out.filter((m, i) => i === 0 || m.text !== out[i - 1].text);
  return dedup.slice(-max);
}

export function readOpenChat(doc: Document, readMessages: boolean, max = 5): ChatContext {
  const composer = pickComposer(doc);
  if (composer) {
    // Walk up until a container yields a recruiter name.
    for (const container of ancestors(composer, 16)) {
      const { name, url } = nameFromContainer(container);
      if (name) {
        return {
          source: 'chat',
          recruiterName: name,
          linkedinUrl: url,
          messages: readMessages ? readMessagesIn(container, name, max) : [],
        };
      }
    }
  }

  // Not found via composer: any visible conversation header on the page (e.g. /messaging thread pane)
  const headers = deepQueryAll<HTMLElement>(
    doc,
    '.msg-overlay-bubble-header__title, .msg-entity-lockup__entity-title, .msg-thread__link-to-profile, [class*="conversation-bubble-header"]',
  ).filter(isVisibleEl);
  for (const h of headers.reverse()) {
    const name = cleanPersonName(h.innerText);
    if (name) {
      const root = ancestors(h, 8).pop() ?? doc.body;
      return {
        source: 'chat',
        recruiterName: name,
        linkedinUrl: profileUrl((h.closest('a') ?? h.querySelector('a'))?.getAttribute('href')),
        messages: readMessages ? readMessagesIn(root, name, max) : [],
      };
    }
  }

  if (/^\/in\//.test(doc.location.pathname)) {
    const name = cleanPersonName(doc.querySelector<HTMLElement>('main h1, h1')?.innerText);
    if (name) return { source: 'profile', recruiterName: name, linkedinUrl: profileUrl(doc.location.pathname), messages: [] };
  }
  return { source: 'none', messages: [] };
}
