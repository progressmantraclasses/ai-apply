/**
 * Drives LinkedIn's own UI on behalf of the user, one profile at a time and only when they click:
 *  1. opens the "Message" composer (or Connect -> "Add a note" when messaging is not available)
 *  2. types the draft into it
 *  3. (separate, explicit step) clicks Send
 * Nothing is sent unless the user presses the Send button in the extension.
 */
export interface ComposeResult {
  ok: boolean;
  stage: 'message' | 'connect-note' | 'none';
  typed: boolean;
  truncatedTo?: number;
  reason?: string;
}
export interface SendResult {
  ok: boolean;
  reason?: string;
}

import { deepQueryAll, isVisibleEl } from './dom-deep';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor<T>(fn: () => T | null | undefined, timeoutMs = 6000, step = 150): Promise<T | null> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(step);
  }
  return fn() ?? null;
}

const isVisible = isVisibleEl;

const norm = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();

function findClickable(root: ParentNode, test: (label: string, text: string, el: HTMLElement) => boolean): HTMLElement | null {
  const nodes = deepQueryAll<HTMLElement>(root, 'button, a[role="button"], a[href], div[role="button"]');
  return nodes.find((el) => isVisible(el) && test(norm(el.getAttribute('aria-label')), norm(el.innerText || el.textContent), el)) ?? null;
}

const COMPOSER_SELECTORS = [
  'div.msg-form__contenteditable[contenteditable="true"]',
  '.msg-form__contenteditable [contenteditable="true"]',
  '.msg-form [contenteditable="true"][role="textbox"]',
  'div[role="textbox"][contenteditable="true"][aria-label*="message" i]',
  '.msg-form [contenteditable="true"]',
  '[contenteditable="true"][aria-label*="write" i]',
  'div[role="textbox"][contenteditable="true"]',
];
const NOTE_SELECTORS = ['textarea#custom-message', 'textarea[name="message"]', '.send-invite textarea'];

function findComposer(doc: Document): HTMLElement | null {
  const seen = new Set<HTMLElement>();
  for (const sel of COMPOSER_SELECTORS) {
    for (const el of deepQueryAll<HTMLElement>(doc, sel)) if (isVisible(el)) seen.add(el);
  }
  const all = Array.from(seen);
  if (!all.length) return null;
  const active = doc.activeElement;
  return all.find((el) => el === active || el.contains(active)) ?? all[all.length - 1];
}
function findNoteBox(doc: Document): HTMLTextAreaElement | null {
  for (const sel of NOTE_SELECTORS) {
    const el = deepQueryAll<HTMLTextAreaElement>(doc, sel).find(isVisible);
    if (el) return el;
  }
  return null;
}

function typeIntoEditable(el: HTMLElement, text: string): boolean {
  el.focus();
  const doc = el.ownerDocument;
  const sel = doc.getSelection();
  const range = doc.createRange();
  range.selectNodeContents(el);
  sel?.removeAllRanges();
  sel?.addRange(range);
  // Replace anything already there, then insert line by line: insertText fires the beforeinput/input events
  // LinkedIn's editor listens to (this enables the Send button) and insertLineBreak keeps paragraphs without sending.
  let done = false;
  try {
    doc.execCommand('delete', false);
    const lines = text.split(/\r?\n/);
    done = true;
    lines.forEach((line, i) => {
      if (i > 0) done = doc.execCommand('insertLineBreak', false) && done;
      if (line) done = doc.execCommand('insertText', false, line) && done;
    });
  } catch {
    done = false;
  }
  if (!done || !norm(el.innerText)) {
    el.textContent = '';
    for (const line of text.split(/\r?\n/)) {
      const p = doc.createElement('p');
      if (line) p.textContent = line;
      else p.appendChild(doc.createElement('br'));
      el.appendChild(p);
    }
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
  }
  return norm(el.innerText).length > 0;
}

function typeIntoTextarea(el: HTMLTextAreaElement, text: string): boolean {
  el.focus();
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  setter?.call(el, text);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return el.value === text;
}

async function openMessageComposer(doc: Document): Promise<'message' | 'connect-note' | null> {
  const main = doc.querySelector('main') ?? doc;

  const messageBtn =
    findClickable(main, (label, text, el) => {
      if (el.closest('.msg-overlay-list-bubble, .msg-overlay-bubble-header')) return false;
      return /^message\b/.test(label) || text === 'message';
    }) ?? null;
  if (messageBtn) {
    messageBtn.click();
    if (await waitFor(() => findComposer(doc), 7000)) return 'message';
  }

  // Not a 1st-degree connection: Connect -> Add a note
  let connect = findClickable(main, (label, text) => /^invite .* to connect/.test(label) || text === 'connect');
  if (!connect) {
    const more = findClickable(main, (label, text) => label === 'more actions' || text === 'more');
    if (more) {
      more.click();
      await sleep(400);
      connect = findClickable(doc, (label, text) => /invite .* to connect/.test(label) || text === 'connect');
    }
  }
  if (connect) {
    connect.click();
    const addNote = await waitFor(() => findClickable(doc, (label, text) => label === 'add a note' || text === 'add a note'), 5000);
    if (addNote) addNote.click();
    if (await waitFor(() => findNoteBox(doc), 5000)) return 'connect-note';
  }
  return null;
}

export async function composeLinkedInMessage(doc: Document, text: string): Promise<ComposeResult> {
  if (!/(^|\.)linkedin\.com$/i.test(doc.location.hostname)) {
    return { ok: false, stage: 'none', typed: false, reason: 'Open a LinkedIn profile or conversation first.' };
  }
  let stage: 'message' | 'connect-note' | null = findComposer(doc) ? 'message' : findNoteBox(doc) ? 'connect-note' : null;
  if (!stage) {
    stage = await openMessageComposer(doc);
  }
  if (!stage) {
    return {
      ok: false,
      stage: 'none',
      typed: false,
      reason:
        'Could not find a Message or Connect button on this page. Open the recruiter profile (linkedin.com/in/...) and try again.',
    };
  }

  if (stage === 'connect-note') {
    const box = findNoteBox(doc)!;
    const max = box.maxLength > 0 ? box.maxLength : 200;
    const finalText = text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
    const typed = typeIntoTextarea(box, finalText);
    return {
      ok: typed,
      stage,
      typed,
      truncatedTo: text.length > max ? max : undefined,
      reason: typed ? undefined : 'Typing into the note box failed.',
    };
  }

  const composer = findComposer(doc)!;
  const typed = typeIntoEditable(composer, text);
  if (typed) {
    const sendBtn = () => findClickable(doc, (label, txt, el) => (el.classList.contains('msg-form__send-button') || label === 'send' || txt === 'send'));
    let ready = await waitFor(() => {
      const b = sendBtn();
      return b && !(b as HTMLButtonElement).disabled ? b : null;
    }, 2500);
    if (!ready) {
      // LinkedIn's editor missed the input: nudge it once more with a real input event.
      composer.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: ' ' }));
      ready = await waitFor(() => {
        const b = sendBtn();
        return b && !(b as HTMLButtonElement).disabled ? b : null;
      }, 1500);
    }
  }
  return { ok: typed, stage, typed, reason: typed ? undefined : 'Typing into the message box failed.' };
}

export async function sendLinkedInMessage(doc: Document): Promise<SendResult> {
  const hasComposer = Boolean(findComposer(doc));
  const hasNote = Boolean(findNoteBox(doc));
  if (!hasComposer && !hasNote) return { ok: false, reason: 'No open LinkedIn message box found.' };

  const find = () =>
    hasNote
      ? findClickable(doc, (label, text) => label === 'send invitation' || label === 'send' || text === 'send')
      : findClickable(doc, (label, text, el) => el.classList.contains('msg-form__send-button') || label === 'send' || text === 'send');
  const btn = await waitFor(() => {
    const b = find();
    return b && !(b as HTMLButtonElement).disabled && b.getAttribute('aria-disabled') !== 'true' ? b : null;
  }, 3500);
  if (!btn) {
    return {
      ok: false,
      reason: find()
        ? 'LinkedIn keeps the Send button disabled (message box is empty, or an invite limit was reached).'
        : 'Send button not found. Press Send on LinkedIn directly.',
    };
  }
  btn.click();
  return { ok: true };
}
