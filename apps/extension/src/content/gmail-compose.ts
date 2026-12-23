/**
 * Types an email draft straight into Gmail's own compose window (To, Subject, Body). Nothing is sent: the user
 * reviews the draft in Gmail and presses Send there. Runs inside the Gmail tab via the popup's executeScript bridge.
 */
const norm = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').trim();

/**
 * Resolves as soon as `fn` returns something. Driven by DOM changes, not by sleeping: Gmail usually sits in a
 * background tab here, where timers are slowed to one per second but mutation callbacks are not.
 */
function waitFor<T>(doc: Document, fn: () => T | null | undefined, timeoutMs = 8000): Promise<T | null> {
  const now = fn();
  if (now) return Promise.resolve(now);
  return new Promise((resolve) => {
    let last = 0;
    const finish = (v: T | null) => {
      observer.disconnect();
      clearInterval(poll);
      clearTimeout(end);
      resolve(v);
    };
    const check = () => {
      last = performance.now();
      const v = fn();
      if (v) finish(v);
    };
    const observer = new MutationObserver(() => {
      // Gmail mutates constantly while loading; the interval below catches anything skipped here.
      if (performance.now() - last >= 10) check();
    });
    observer.observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class', 'email', 'data-hovercard-id'] });
    const poll = setInterval(check, 30);
    const end = setTimeout(() => finish(fn() ?? null), timeoutMs);
  });
}

function visible(el: Element | null | undefined): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return false;
  const st = getComputedStyle(el);
  return st.visibility !== 'hidden' && st.display !== 'none';
}

const SUBJECT_SEL = 'input[name="subjectbox"]';
const BODY_SEL = [
  'div[aria-label="Message Body"][contenteditable="true"]',
  'div[role="textbox"][g_editable="true"]',
  'div[role="textbox"][aria-multiline="true"][contenteditable="true"]',
  'div[aria-label="Message Body"]',
].join(', ');
const TO_SEL = [
  'input[aria-label="To recipients"]',
  'input[aria-label^="To"]',
  'textarea[name="to"]',
  'input[peoplekit-id]',
  'input[aria-label="Recipients"]',
  '[role="combobox"][aria-label*="recipient" i]',
].join(', ');

interface ComposeParts {
  root: HTMLElement;
  subject: HTMLInputElement;
  body: HTMLElement;
}

/** Every open compose window (docked, pop-out or full screen), oldest first. */
function composeWindows(doc: Document): ComposeParts[] {
  const out: ComposeParts[] = [];
  for (const subject of Array.from(doc.querySelectorAll<HTMLInputElement>(SUBJECT_SEL))) {
    if (!visible(subject)) continue;
    let root: HTMLElement | null = subject;
    let body: HTMLElement | null = null;
    for (let i = 0; i < 14 && root; i += 1) {
      root = root.parentElement;
      body = root?.querySelector<HTMLElement>(BODY_SEL) ?? null;
      if (body && visible(body)) break;
      body = null;
    }
    if (root && body) out.push({ root, subject, body });
  }
  return out;
}

function findComposeButton(doc: Document): HTMLElement | null {
  const byGh = doc.querySelector<HTMLElement>('div[gh="cm"]');
  if (visible(byGh)) return byGh;
  const all = Array.from(doc.querySelectorAll<HTMLElement>('div[role="button"], button, a[role="button"]'));
  return all.find((el) => visible(el) && /^compose$/i.test(norm(el.getAttribute('aria-label') || el.innerText))) ?? null;
}

function setInputValue(el: HTMLInputElement | HTMLTextAreaElement, text: string): boolean {
  el.focus();
  el.select?.();
  let ok = false;
  try {
    ok = el.ownerDocument.execCommand('insertText', false, text);
  } catch {
    ok = false;
  }
  if (!ok || norm(el.value) !== norm(text)) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  return norm(el.value) === norm(text);
}

const SIGNATURE_SEL = '.gmail_signature, [data-smartmail="gmail_signature"]';

/** Text the user (or we) typed, without Gmail's automatic signature. */
function bodyText(el: HTMLElement): string {
  const copy = el.cloneNode(true) as HTMLElement;
  copy.querySelectorAll(`${SIGNATURE_SEL}, .gmail_signature_prefix`).forEach((x) => x.remove());
  copy.querySelectorAll('br, div, p').forEach((x) => x.append(' '));
  return norm(copy.textContent);
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function setBody(el: HTMLElement, text: string): boolean {
  const doc = el.ownerDocument;
  const lines = text.split(/\r?\n/);
  const want = norm(text);
  const typed = () => bodyText(el) === want;
  const sig = el.querySelector(SIGNATURE_SEL);
  const keep = sig ? (sig.closest('div[class*="gmail_signature"]') ?? sig) : null;
  const beforeSignature = (): Range => {
    const range = doc.createRange();
    range.selectNodeContents(el);
    if (keep) range.setEndBefore(keep);
    return range;
  };
  // Replace our draft but keep the user's Gmail signature, if one was auto-inserted. The browser moves a caret that
  // touches the signature inside it, so the text gets its own empty line to go into.
  const select = () => {
    el.focus();
    const range = beforeSignature();
    if (keep) {
      range.deleteContents();
      const line = doc.createElement('div');
      line.appendChild(doc.createElement('br'));
      keep.before(line);
      range.selectNodeContents(line);
    }
    const sel = doc.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  };
  const run = (fn: () => void): boolean => {
    try {
      select();
      fn();
    } catch {
      return false;
    }
    return typed();
  };

  // One edit for the whole message, in the same markup Gmail writes itself (one <div> per line).
  if (run(() => doc.execCommand('insertHTML', false, lines.map((l) => `<div>${l ? escapeHtml(l) : '<br>'}</div>`).join('')))) return true;
  // Then line by line, as a keyboard would.
  if (
    run(() => {
      doc.execCommand('delete', false);
      lines.forEach((line, i) => {
        if (i > 0) doc.execCommand('insertLineBreak', false);
        if (line) doc.execCommand('insertText', false, line);
      });
    })
  )
    return true;
  // Last resort: write the nodes directly, still leaving the signature alone.
  const range = beforeSignature();
  range.deleteContents();
  const nodes = doc.createDocumentFragment();
  for (const line of lines) {
    const d = doc.createElement('div');
    if (line) d.textContent = line;
    else d.appendChild(doc.createElement('br'));
    nodes.appendChild(d);
  }
  range.insertNode(nodes);
  el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
  return typed();
}

type RecipientInput = HTMLInputElement | HTMLTextAreaElement;
const CHIP_SEL = '[data-hovercard-id*="@"], span[email*="@"]';

/** Addresses already turned into recipient chips in this compose window. */
function recipientChips(target: ComposeParts): string[] {
  return Array.from(target.root.querySelectorAll(CHIP_SEL))
    .filter((c) => !target.body.contains(c))
    .map((c) => (c.getAttribute('data-hovercard-id') || c.getAttribute('email') || '').toLowerCase());
}

/** The To field, opening it first when Gmail has folded the recipients into one line. */
async function openToField(doc: Document, target: ComposeParts): Promise<RecipientInput | null> {
  const find = () => target.root.querySelector<RecipientInput>(TO_SEL);
  const shown = () => {
    const el = find();
    return visible(el) ? el : null;
  };
  const ready = shown();
  if (ready) return ready;
  const hidden = await waitFor(doc, find, 1000);
  if (!hidden) return null;
  if (visible(hidden)) return hidden;
  let fold: HTMLElement | null = hidden.parentElement;
  while (fold && fold !== target.root && !visible(fold)) fold = fold.parentElement;
  hidden.focus();
  if (fold && fold !== target.root) fold.click();
  else hidden.click();
  return (await waitFor(doc, shown, 1500)) ?? find();
}

export interface GmailComposeInput {
  to?: string;
  subject: string;
  body: string;
}
export interface GmailComposeResult {
  ok: boolean;
  typed: { to: boolean; subject: boolean; body: boolean };
  reason?: string;
}

interface W extends Window {
  __apGmailLast?: { subject: string; body: string };
}

/** Safe to fill: untouched, or holding the draft we typed earlier. Never a message the user is writing. */
function isReusable(c: ComposeParts, last: W['__apGmailLast']): boolean {
  const body = bodyText(c.body);
  const subject = norm(c.subject.value);
  if (last && body && body.startsWith(norm(last.body).slice(0, 40))) return true;
  return !body && (!subject || subject === norm(last?.subject));
}

export async function composeGmailDraft(doc: Document, input: GmailComposeInput): Promise<GmailComposeResult> {
  const fail = (reason: string): GmailComposeResult => ({ ok: false, typed: { to: false, subject: false, body: false }, reason });
  if (!/(^|\.)mail\.google\.com$/i.test(doc.location.hostname)) return fail('Open Gmail (mail.google.com) first.');
  if (/accounts\.google\.com/.test(doc.location.href)) return fail('Sign in to Gmail first.');
  const win = window as W;

  const open = composeWindows(doc);
  const newest = open[open.length - 1];
  let target: ComposeParts | null = newest && isReusable(newest, win.__apGmailLast) ? newest : null;
  if (!target) {
    const known = new Set(open.map((c) => c.subject));
    const btn = await waitFor(doc, () => findComposeButton(doc), 20000);
    if (!btn) return fail('Could not find the Compose button. Open your Gmail inbox and try again.');
    btn.click();
    target = await waitFor(doc, () => composeWindows(doc).find((c) => !known.has(c.subject)), 10000);
    if (!target) return fail('Gmail did not open a compose window.');
  }
  const compose = target;

  // To, Subject and Body go in back to back. Moving on to the subject is what makes Gmail turn the typed address into
  // a recipient chip, so the only thing left to wait for is that chip.
  const typed = { to: true, subject: false, body: false };
  const to = input.to?.trim();
  const others = to ? recipientChips(compose).filter((e) => e !== to.toLowerCase()) : [];
  let toEl: RecipientInput | null = null;
  if (to && !recipientChips(compose).includes(to.toLowerCase())) {
    toEl = await openToField(doc, compose);
    typed.to = toEl ? setInputValue(toEl, to) : false;
  }
  typed.subject = setInputValue(compose.subject, input.subject);
  typed.body = setBody(compose.body, input.body);
  win.__apGmailLast = { subject: input.subject, body: input.body };

  if (to && toEl && typed.to) {
    const field = toEl;
    const accepted = () => recipientChips(compose).includes(to.toLowerCase()) || !field.isConnected || norm(field.value).length === 0;
    if (!(await waitFor(doc, accepted, 400))) {
      // Gmail missed the focus change (common in a background tab): leave the field once more.
      field.focus();
      compose.subject.focus();
      typed.to = Boolean(await waitFor(doc, accepted, 600)) || norm(field.value).toLowerCase() === to.toLowerCase();
      compose.body.focus();
    }
  }

  const ok = typed.subject && typed.body;
  const missing = [!typed.to && 'recipient', !typed.subject && 'subject', !typed.body && 'body'].filter(Boolean).join(', ');
  const note = !typed.to
    ? 'Recipient was not accepted: add it in Gmail.'
    : others.length
      ? `This draft was already addressed to ${[...new Set(others)].join(', ')}: check the recipients in Gmail.`
      : undefined;
  return { ok, typed, reason: ok ? note : `Could not type the ${missing} into Gmail.` };
}
