/**
 * Talks to the LinkedIn tab through chrome.scripting.executeScript instead of a long-lived content-script
 * listener. Every call injects the (idempotent) bridge bundle first, so it always runs the latest code, works
 * on a tab that was open before the extension was reloaded, and needs no message-channel round trip.
 */
import type { OutreachPageContext } from '../content/outreach-extract';
import { waitForTabLoad } from '../lib/wait';

const LINKEDIN_RE = /^https:\/\/([a-z0-9-]+\.)?linkedin\.com\//i;

export async function linkedInTabId(): Promise<number> {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  let tab = tabs[0];
  if (!tab || !LINKEDIN_RE.test(tab.url || '')) {
    // The popup may be attached to a different window (side panel / detached): fall back to any active LinkedIn tab.
    const all = await chrome.tabs.query({ active: true });
    tab = all.find((t) => LINKEDIN_RE.test(t.url || '')) ?? tab;
  }
  if (!tab?.id || !LINKEDIN_RE.test(tab.url || '')) {
    throw new Error("Open the recruiter's chat or profile on linkedin.com in the active tab first.");
  }
  return tab.id;
}

/**
 * Path of the bridge bundle inside the loaded extension. The extension can be loaded from `apps/extension`
 * (files live under dist/) or from `apps/extension/dist` itself, so derive it from the manifest's own content
 * script path instead of hard-coding a folder.
 */
function bridgeFile(): string {
  const contentJs = chrome.runtime.getManifest().content_scripts?.[0]?.js?.[0] || 'content.js';
  const dir = contentJs.includes('/') ? contentJs.slice(0, contentJs.lastIndexOf('/') + 1) : '';
  return `${dir}linkedin-inject.js`;
}

type Method = 'readChat' | 'compose' | 'send' | 'selection' | 'page';

const NO_BRIDGE = 'JobSpirit could not attach to this LinkedIn tab. Reload the extension, refresh the LinkedIn page once, and try again.';

/** Tabs that already run this popup's version of the bridge. A page load clears it, which the call itself detects. */
const attached = new Set<number>();

async function inject(tabId: number): Promise<void> {
  // Best effort: LinkedIn pages also get the bridge from the manifest. Only a missing bridge afterwards is fatal.
  await chrome.scripting
    .executeScript({ target: { tabId }, files: [bridgeFile()] })
    .then(() => attached.add(tabId))
    .catch(() => undefined);
}

type BridgeResult<T> = (T & { __bridgeError?: string; __missing?: boolean }) | undefined;

async function callBridge<T>(tabId: number, method: Method, args: unknown[]): Promise<BridgeResult<T>> {
  const [out] = await chrome.scripting.executeScript({
    target: { tabId },
    func: async (m: string, a: unknown[]) => {
      const api = (window as unknown as { __apLinkedIn?: Record<string, (...x: unknown[]) => unknown> }).__apLinkedIn;
      if (!api || typeof api[m] !== 'function') return { __missing: true };
      try {
        return await api[m](...a);
      } catch (e) {
        return { __bridgeError: e instanceof Error ? e.message : String(e) };
      }
    },
    // executeScript cannot pass undefined.
    args: [method, args.filter((a) => a !== undefined)],
  });
  return out?.result as BridgeResult<T>;
}

export async function linkedInCall<T>(tabId: number, method: Method, args: unknown[] = []): Promise<T> {
  try {
    if (!attached.has(tabId)) await inject(tabId);
    let result = await callBridge<T>(tabId, method, args);
    if (result && typeof result === 'object' && result.__missing) {
      await inject(tabId);
      result = await callBridge<T>(tabId, method, args);
      if (result && typeof result === 'object' && result.__missing) throw new Error(NO_BRIDGE);
    }
    if (result && typeof result === 'object' && result.__bridgeError) throw new Error(result.__bridgeError);
    return result as T;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/cannot access|cannot be scripted|extensions gallery|permission/i.test(msg)) {
      throw new Error('Chrome blocked access to this tab. Reload the LinkedIn page once and try again.');
    }
    throw e;
  }
}

/** Recruiter, company, role and text of the page in the active tab. Null when there is nothing to read. */
export async function readActivePage(): Promise<OutreachPageContext | null> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !/^https?:\/\//i.test(tab.url || '') || GMAIL_RE.test(tab.url || '')) return null;
  return (await linkedInCall<OutreachPageContext | null>(tab.id, 'page')) ?? null;
}

const GMAIL_RE = /^https:\/\/mail\.google\.com\//i;

export interface GmailComposeOutcome {
  ok: boolean;
  typed: { to: boolean; subject: boolean; body: boolean };
  reason?: string;
}

/** Finds the user's Gmail tab (or opens one in the background) and waits until it has finished loading. */
async function gmailTabId(): Promise<number> {
  const active = (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  let tab = active && GMAIL_RE.test(active.url || '') ? active : undefined;
  if (!tab) tab = (await chrome.tabs.query({ url: 'https://mail.google.com/*' }))[0];
  if (!tab) tab = await chrome.tabs.create({ url: 'https://mail.google.com/mail/u/0/#inbox', active: false });
  if (!tab.id) throw new Error('Could not open Gmail.');
  const id = tab.id;
  await waitForTabLoad(id, 30_000);
  const loaded = await chrome.tabs.get(id).catch(() => null);
  if (!loaded) throw new Error('The Gmail tab was closed.');
  // Signed out, Gmail redirects to the Google sign-in page or to its product page.
  if (loaded.url && !GMAIL_RE.test(loaded.url)) throw new Error('Sign in to Gmail in the opened tab, then press the button again.');
  return id;
}

/** Types To / Subject / Body into a Gmail compose window (opening Gmail and Compose if needed). Never sends. */
export async function gmailCompose(input: { to?: string; subject: string; body: string }): Promise<GmailComposeOutcome> {
  const tabId = await gmailTabId();
  const file = bridgeFile();
  const candidates = [file];
  for (const f of candidates) {
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: [f] });
      break;
    } catch {
      /* try next */
    }
  }
  const [out] = await chrome.scripting.executeScript({
    target: { tabId },
    func: async (a: { to?: string; subject: string; body: string }) => {
      const api = (window as unknown as { __apGmail?: { compose: (x: unknown) => Promise<unknown> } }).__apGmail;
      if (!api) return { __bridgeError: 'JobSpirit could not attach to Gmail. Reload the extension, refresh Gmail once, and try again.' };
      try {
        return await api.compose(a);
      } catch (e) {
        return { __bridgeError: e instanceof Error ? e.message : String(e) };
      }
    },
    args: [input],
  });
  const result = out?.result as (GmailComposeOutcome & { __bridgeError?: string }) | undefined;
  if (result?.__bridgeError) throw new Error(result.__bridgeError);
  if (!result) throw new Error('Gmail did not respond.');
  // Switching tabs closes the popup, and with it anything the user still has to read (e.g. an old recipient left in To).
  if (result.reason) return result;
  // Bring Gmail forward only after typing: switching tabs earlier can close a popup mid-flow.
  await chrome.tabs.update(tabId, { active: true }).catch(() => undefined);
  const t = await chrome.tabs.get(tabId).catch(() => undefined);
  if (t?.windowId) await chrome.windows.update(t.windowId, { focused: true }).catch(() => undefined);
  return result;
}
