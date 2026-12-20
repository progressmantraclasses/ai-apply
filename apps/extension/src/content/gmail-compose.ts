/**
 * Types an email draft straight into Gmail's own compose window (To, Subject, Body). Nothing is sent: the user
 * reviews the draft in Gmail and presses Send there. Runs inside the Gmail tab via the popup's executeScript bridge.
 */
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const norm = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').trim();

async function waitFor<T>(fn: () => T | null | undefined, timeoutMs = 8000, step = 150): Promise<T | null> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(step);
  }
  return fn() ?? null;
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

function setBody(el: HTMLElement, text: string): boolean {
  const doc = el.ownerDocument;
  el.focus();
  const sel = doc.getSelection();
  const range = doc.createRange();
  // Replace our draft but keep the user's Gmail signature, if one was auto-inserted.
  const sig = el.querySelector('.gmail_signature, [data-smartmail="gmail_signature"]');
  range.selectNodeContents(el);
  if (sig) range.setEndBefore(sig.closest('div[class*="gmail_signature"]') ?? sig);
  sel?.removeAllRanges();
  sel?.addRange(range);
  let done = false;
  try {
    doc.execCommand('delete', false);
    done = true;
    text.split(/\r?\n/).forEach((line, i) => {
      if (i > 0) done = doc.execCommand('insertLineBreak', false) && done;
      if (line) done = doc.execCommand('insertText', false, line) && done;
    });
  } catch {
    done = false;
  }
  if (!done || !norm(el.innerText)) {
    el.replaceChildren();
    for (const line of text.split(/\r?\n/)) {
      const d = doc.createElement('div');
      if (line) d.textContent = line;
      else d.appendChild(doc.createElement('br'));
      el.appendChild(d);
    }
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
  }
  return norm(el.innerText).length > 0;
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
  __apGmailLast?: string;
}

export async function composeGmailDraft(doc: Document, input: GmailComposeInput): Promise<GmailComposeResult> {
  const fail = (reason: string): GmailComposeResult => ({ ok: false, typed: { to: false, subject: false, body: false }, reason });
  if (!/(^|\.)mail\.google\.com$/i.test(doc.location.hostname)) return fail('Open Gmail (mail.google.com) first.');
  if (/accounts\.google\.com/.test(doc.location.href)) return fail('Sign in to Gmail first.');
  const win = window as W;

  // Reuse the newest open draft only if it is empty or is the one we typed earlier; never overwrite the user's work.
  let target: ComposeParts | null = null;
  const open = composeWindows(doc);
  const last = open[open.length - 1];
  if (last) {
    const body = norm(last.body.innerText);
    const sigOnly = !body || (win.__apGmailLast && body.startsWith(norm(win.__apGmailLast).slice(0, 40)));
    if (sigOnly || !norm(last.subject.value)) target = last;
  }
  if (!target) {
    const before = open.length;
    const btn = await waitFor(() => findComposeButton(doc), 20000);
    if (!btn) return fail('Could not find the Compose button. Open your Gmail inbox and try again.');
    btn.click();
    target = await waitFor(() => {
      const now = composeWindows(doc);
      return now.length > before ? now[now.length - 1] : before === 0 ? now[0] : null;
    }, 10000);
    if (!target) return fail('Gmail did not open a compose window.');
  }

  const typed = { to: false, subject: false, body: false };

  const to = input.to?.trim();
  if (to) {
    const rootEl = target.root;
    let toEl = rootEl.querySelector<HTMLInputElement | HTMLTextAreaElement>(TO_SEL);
    if (toEl && !visible(toEl)) {
      await waitFor(() => {
        const el = rootEl.querySelector<HTMLInputElement | HTMLTextAreaElement>(TO_SEL);
        return visible(el) ? el : null;
      }, 2500);
      toEl = rootEl.querySelector<HTMLInputElement | HTMLTextAreaElement>(TO_SEL);
    }
    if (toEl && !visible(toEl)) {
      toEl.click();
      await sleep(250);
      toEl = target.root.querySelector<HTMLInputElement | HTMLTextAreaElement>(TO_SEL);
    }
    if (toEl) {
      setInputValue(toEl, to);
      await sleep(250);
      // Moving focus on makes Gmail turn the typed address into a recipient chip.
      target.subject.focus();
      await sleep(250);
      typed.to = Boolean(
        target.root.querySelector(`[data-hovercard-id="${CSS.escape(to)}"], span[email="${CSS.escape(to)}"]`) ||
          norm((toEl as HTMLInputElement).value).length === 0 ||
          norm(target.root.innerText).toLowerCase().includes(to.toLowerCase()),
      );
    }
  } else {
    typed.to = true;
  }

  typed.subject = setInputValue(target.subject, input.subject);
  typed.body = setBody(target.body, input.body);
  win.__apGmailLast = input.body;
  await sleep(200);

  const ok = typed.subject && typed.body;
  const missing = [!typed.to && 'recipient', !typed.subject && 'subject', !typed.body && 'body'].filter(Boolean).join(', ');
  return {
    ok,
    typed,
    reason: ok ? (typed.to ? undefined : 'Recipient was not accepted: add it in Gmail.') : `Could not type the ${missing} into Gmail.`,
  };
}
