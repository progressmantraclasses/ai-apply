/**
 * Talks to the LinkedIn tab through chrome.scripting.executeScript instead of a long-lived content-script
 * listener. Every call injects the (idempotent) bridge bundle first, so it always runs the latest code, works
 * on a tab that was open before the extension was reloaded, and needs no message-channel round trip.
 */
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

type Method = 'readChat' | 'compose' | 'send' | 'selection';

export async function linkedInCall<T>(tabId: number, method: Method, args: unknown[] = []): Promise<T> {
  try {
    // Injection is best-effort: LinkedIn pages already get the bridge from the manifest content script, so a
    // failure here (wrong path, build layout) must not block the call. Only a missing bridge afterwards is fatal.
    const candidates = [bridgeFile(), chrome.runtime.getManifest().content_scripts?.[0]?.js?.[0] || 'content.js'];
    for (const file of candidates) {
      try {
        await chrome.scripting.executeScript({ target: { tabId }, files: [file] });
        break;
      } catch {
        /* try the next candidate */
      }
    }
    const [out] = await chrome.scripting.executeScript({
      target: { tabId },
      func: async (m: string, a: unknown[]) => {
        const api = (window as unknown as { __apLinkedIn?: Record<string, (...x: unknown[]) => unknown> }).__apLinkedIn;
        if (!api || typeof api[m] !== 'function') return { __bridgeError: 'ApplyPilot could not attach to this LinkedIn tab. Reload the extension, refresh the LinkedIn page once, and try again.' };
        try {
          return await api[m](...a);
        } catch (e) {
          return { __bridgeError: e instanceof Error ? e.message : String(e) };
        }
      },
      args: [method, args],
    });
    const result = out?.result as (T & { __bridgeError?: string }) | undefined;
    if (result && typeof result === 'object' && '__bridgeError' in result && result.__bridgeError) {
      throw new Error(result.__bridgeError);
    }
    return result as T;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/cannot access|cannot be scripted|extensions gallery|permission/i.test(msg)) {
      throw new Error('Chrome blocked access to this tab. Reload the LinkedIn page once and try again.');
    }
    throw e;
  }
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
  for (let i = 0; i < 60; i += 1) {
    const t = await chrome.tabs.get(id);
    if (t.status === 'complete' && GMAIL_RE.test(t.url || '')) break;
    if (t.url && /accounts\.google\.com/.test(t.url)) throw new Error('Sign in to Gmail in the opened tab, then press the button again.');
    await new Promise((r) => setTimeout(r, 500));
  }
  return id;
}

/** Types To / Subject / Body into a Gmail compose window (opening Gmail and Compose if needed). Never sends. */
export async function gmailCompose(input: { to?: string; subject: string; body: string }): Promise<GmailComposeOutcome> {
  const tabId = await gmailTabId();
  const file = bridgeFile();
  const candidates = [file, chrome.runtime.getManifest().content_scripts?.[0]?.js?.[0] || 'content.js'];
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
      if (!api) return { __bridgeError: 'ApplyPilot could not attach to Gmail. Reload the extension, refresh Gmail once, and try again.' };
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
  // Bring Gmail forward only after typing: switching tabs earlier can close a popup mid-flow.
  await chrome.tabs.update(tabId, { active: true }).catch(() => undefined);
  const t = await chrome.tabs.get(tabId).catch(() => undefined);
  if (t?.windowId) await chrome.windows.update(t.windowId, { focused: true }).catch(() => undefined);
  return result;
}
