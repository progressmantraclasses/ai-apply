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
  /** The box no longer holds the text we typed (the user changed it, or it was sent). Nothing was touched. */
  changed?: boolean;
  reason?: string;
}
export interface SendResult {
  ok: boolean;
  reason?: string;
}

import { isVisibleEl } from './dom-deep';
import { queryIn, searchRoots, waitForDom } from './linkedin-dom';

const isVisible = isVisibleEl;

const norm = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();

function findClickable(root: ParentNode, test: (label: string, text: string, el: HTMLElement) => boolean): HTMLElement | null {
  const nodes = queryIn<HTMLElement>(searchRoots(root), 'button, a[role="button"], a[href], div[role="button"]');
  // textContent first and visibility last: innerText and getBoundingClientRect both force a layout.
  return nodes.find((el) => test(norm(el.getAttribute('aria-label')), norm(el.textContent), el) && isVisible(el)) ?? null;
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

function findComposer(doc: Document, roots = searchRoots(doc)): HTMLElement | null {
  const all = queryIn<HTMLElement>(roots, COMPOSER_SELECTORS.join(', ')).filter(isVisible);
  if (!all.length) return null;
  const active = doc.activeElement;
  return all.find((el) => el === active || el.contains(active)) ?? all[all.length - 1];
}
function findNoteBox(doc: Document, roots = searchRoots(doc)): HTMLTextAreaElement | null {
  return queryIn<HTMLTextAreaElement>(roots, NOTE_SELECTORS.join(', ')).find(isVisible) ?? null;
}

const visibleLines = (t: string): string => t.split(/\r?\n/).map(norm).filter(Boolean).join('\n');

function selectAll(el: HTMLElement): void {
  const doc = el.ownerDocument;
  const sel = doc.getSelection();
  const range = doc.createRange();
  range.selectNodeContents(el);
  sel?.removeAllRanges();
  sel?.addRange(range);
}

/** Replaces the content of the box. The whole text goes in as one edit; the other two ways are fallbacks. */
function typeIntoEditable(el: HTMLElement, text: string): boolean {
  const doc = el.ownerDocument;
  const wanted = visibleLines(text);
  const landed = () => visibleLines(el.innerText) === wanted;
  el.focus();
  try {
    // insertText fires the beforeinput/input events LinkedIn's editor listens to, which enables its Send button.
    selectAll(el);
    doc.execCommand('insertText', false, text);
    if (landed()) return true;
    // An editor that drops line breaks from one edit gets them one by one.
    selectAll(el);
    doc.execCommand('delete', false);
    text.split(/\r?\n/).forEach((line, i) => {
      if (i > 0) doc.execCommand('insertLineBreak', false);
      if (line) doc.execCommand('insertText', false, line);
    });
    if (landed()) return true;
  } catch {
    /* use the DOM directly below */
  }
  el.replaceChildren(
    ...text.split(/\r?\n/).map((line) => {
      const p = doc.createElement('p');
      if (line) p.textContent = line;
      else p.appendChild(doc.createElement('br'));
      return p;
    }),
  );
  el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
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

function findMessageButton(main: ParentNode): HTMLElement | null {
  return findClickable(main, (label, text, el) => {
    if (el.closest('.msg-overlay-list-bubble, .msg-overlay-bubble-header')) return false;
    return /^message\b/.test(label) || text === 'message';
  });
}

/**
 * Which box a draft would go into, without clicking anything, so the right length is written the first time.
 * Undefined when the page has neither.
 */
export function peekComposeTarget(doc: Document): { stage: 'message' | 'connect-note'; noteMax?: number } | undefined {
  const roots = searchRoots(doc);
  if (findComposer(doc, roots)) return { stage: 'message' };
  const note = findNoteBox(doc, roots);
  if (note) return { stage: 'connect-note', noteMax: noteLimit(note) };
  if (!/^\/in\//.test(doc.location.pathname)) return undefined;
  const main = doc.querySelector('main') ?? doc;
  if (findMessageButton(main)) return { stage: 'message' };
  return findClickable(main, (label, text) => /^invite .* to connect/.test(label) || text === 'connect') ? { stage: 'connect-note' } : undefined;
}

const noteLimit = (box: HTMLTextAreaElement): number => (box.maxLength > 0 ? box.maxLength : 200);

async function openMessageComposer(doc: Document): Promise<'message' | 'connect-note' | null> {
  const main = doc.querySelector('main') ?? doc;

  const messageBtn = findMessageButton(main);
  if (messageBtn) {
    messageBtn.click();
    if (await waitForDom(doc, () => findComposer(doc), 7000)) return 'message';
  }

  // Not a 1st-degree connection: Connect -> Add a note
  let connect = findClickable(main, (label, text) => /^invite .* to connect/.test(label) || text === 'connect');
  if (!connect) {
    const more = findClickable(main, (label, text) => label === 'more actions' || text === 'more');
    if (more) {
      more.click();
      connect = await waitForDom(doc, () => findClickable(doc, (label, text) => /invite .* to connect/.test(label) || text === 'connect'), 2000);
    }
  }
  if (connect) {
    connect.click();
    const isAddNote = (label: string, text: string) => label === 'add a note' || text === 'add a note';
    const next = await waitForDom<HTMLElement>(doc, () => findNoteBox(doc) ?? findClickable(doc, isAddNote), 5000);
    if (next && !(next instanceof HTMLTextAreaElement)) next.click();
    if (next && (await waitForDom(doc, () => findNoteBox(doc), 5000))) return 'connect-note';
  }
  return null;
}

/**
 * Types `text` into the open box, opening one if needed. With `onlyIf`, the box must still hold exactly that text:
 * used to replace our own instant draft with the AI one without ever overwriting something the user wrote.
 */
export async function composeLinkedInMessage(doc: Document, text: string, onlyIf?: string): Promise<ComposeResult> {
  if (!/(^|\.)linkedin\.com$/i.test(doc.location.hostname)) {
    return { ok: false, stage: 'none', typed: false, reason: 'Open a LinkedIn profile or conversation first.' };
  }
  let stage: 'message' | 'connect-note' | null = findComposer(doc) ? 'message' : findNoteBox(doc) ? 'connect-note' : null;
  if (onlyIf !== undefined) {
    const box = stage === 'message' ? findComposer(doc)! : stage === 'connect-note' ? findNoteBox(doc)! : null;
    const current = box instanceof HTMLTextAreaElement ? box.value : (box?.innerText ?? '');
    if (visibleLines(current) !== visibleLines(onlyIf)) {
      return { ok: false, stage: stage ?? 'none', typed: false, changed: true, reason: 'The text in the LinkedIn box was changed, so it was left as it is.' };
    }
  }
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
    const max = noteLimit(box);
    // Never type a cut-off note: the caller writes one that fits.
    if (text.length > max) {
      return { ok: false, stage, typed: false, truncatedTo: max, reason: `This note box holds ${max} characters.` };
    }
    const typed = typeIntoTextarea(box, text);
    return { ok: typed, stage, typed, reason: typed ? undefined : 'Typing into the note box failed.' };
  }

  const composer = findComposer(doc)!;
  const typed = typeIntoEditable(composer, text);
  if (typed) {
    const ready = () => {
      const b = findClickable(doc, (label, txt, el) => el.classList.contains('msg-form__send-button') || label === 'send' || txt === 'send');
      return b && !(b as HTMLButtonElement).disabled ? b : null;
    };
    if (!(await waitForDom(doc, ready, 600))) {
      // LinkedIn's editor missed the input: nudge it once more with a real input event.
      composer.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: ' ' }));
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
  const btn = await waitForDom(doc, () => {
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
