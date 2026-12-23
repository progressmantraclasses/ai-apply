import type { ATSPlatform } from '@applypilot/shared-types';

/**
 * Condition waits shared by the popup and the service worker. Every wait checks first and sleeps second, so a page
 * that is already ready costs nothing, and every wait has a deadline so a slow page cannot hang the flow.
 *
 * Polling runs on the extension side on purpose: Chrome throttles timers inside background tabs to about one per
 * second, and the auto-apply queue opens its tabs in the background.
 */

export const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface PollOptions {
  timeoutMs: number;
  /** First gap between checks; it grows slowly so a long wait does not keep the page busy. */
  intervalMs?: number;
  maxIntervalMs?: number;
  signal?: AbortSignal;
}

/** Resolves with the first truthy result, or null once the deadline passes. */
export async function pollUntil<T>(check: () => T | Promise<T>, opts: PollOptions): Promise<NonNullable<T> | null> {
  const { timeoutMs, intervalMs = 50, maxIntervalMs = 250, signal } = opts;
  const start = Date.now();
  for (;;) {
    signal?.throwIfAborted();
    const value = await check();
    if (value) return value as NonNullable<T>;
    const elapsed = Date.now() - start;
    if (elapsed >= timeoutMs) return null;
    await delay(Math.min(Math.max(intervalMs, elapsed / 10), maxIntervalMs, timeoutMs - elapsed));
  }
}

/** Rejects when `promise` takes longer than `timeoutMs`; the timer is always cleared. */
export function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** The value if it is there within `ms`, otherwise null; the promise itself carries on. */
export const readyWithin = <T>(promise: Promise<T>, ms: number): Promise<T | null> =>
  withTimeout(promise, ms, 'not ready').catch(() => null);

/** Resolves when the tab reports a finished load (or is closed, or the deadline passes). */
export function waitForTabLoad(tabId: number, timeoutMs = 20000): Promise<void> {
  return new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      resolve();
    };
    const onUpdated = (id: number, info: chrome.tabs.TabChangeInfo) => {
      if (id === tabId && info.status === 'complete') finish();
    };
    const onRemoved = (id: number) => {
      if (id === tabId) finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    // Listen before reading the status, so a load that finishes in between is not missed.
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
    chrome.tabs.get(tabId).then(
      (tab) => {
        if (tab.status === 'complete' && !tab.pendingUrl) finish();
      },
      finish,
    );
  });
}

export async function injectContentScript(tabId: number): Promise<void> {
  const file = chrome.runtime.getManifest().content_scripts?.[0]?.js?.[0] || 'content.js';
  // executeScript itself waits for document_idle and resolves after the script ran, so its listener is registered.
  await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: [file] });
}

export interface FormStatus {
  ready: boolean;
  stepSignature?: string;
  atFinalReview?: boolean;
  error?: string;
}

export interface PageState {
  status: FormStatus;
  /** Milliseconds since the page last added or removed elements. */
  quietMs: number;
  /** document.readyState === 'complete' */
  loaded: boolean;
  /** Something visible is marked aria-busy. */
  busy: boolean;
  /** Every field that was visible when "Next" was last pressed is still visible. */
  sameFields: boolean;
}

async function rawPageState(tabId: number, platform?: ATSPlatform): Promise<PageState | null> {
  const res = (await withTimeout(
    chrome.tabs.sendMessage(tabId, { type: 'PAGE_STATE', platform }, { frameId: 0 }),
    3000,
    'Tab response timed out',
  ).catch(() => null)) as PageState | null | undefined;
  return res?.status ? res : null;
}

/** Page state, or null while the tab is between two documents. Re-attaches the content script after a navigation. */
export async function readPageState(tabId: number, platform?: ATSPlatform): Promise<PageState | null> {
  const state = await rawPageState(tabId, platform);
  if (state) return state;
  const tab = await chrome.tabs.get(tabId); // throws when the user closed the tab
  if (tab.pendingUrl || tab.url === 'about:blank') return null;
  const injected = await withTimeout(injectContentScript(tabId), 5000, 'Tab is still loading').then(
    () => true,
    () => false,
  );
  return injected ? rawPageState(tabId, platform) : null;
}

/**
 * Ready ping for a tab that was just opened: returns once our content script answers in it, without waiting for
 * trailing images and trackers the way a tab "complete" status does.
 */
export async function waitForContentReady(tabId: number, timeoutMs = 20000): Promise<void> {
  const ready = await pollUntil(() => readPageState(tabId), { timeoutMs });
  // Surface the real reason (blocked page, missing permission) instead of a vague timeout.
  if (!ready) await withTimeout(injectContentScript(tabId), 5000, 'The page did not finish loading in time.');
}

/** The page has stopped rendering. Pages with endless trackers never "complete", so a long quiet spell counts too. */
export function isSettled(s: PageState, quietMs = 200): boolean {
  return !s.busy && s.quietMs >= quietMs && (s.loaded || s.quietMs >= 1000);
}

export interface OpenFormResult {
  ready: boolean;
  authRequired?: boolean;
  /** The Apply button was pressed, whether or not a form appeared afterwards. */
  triggered: boolean;
  error?: string;
}

/** Opens the application form if it is not already open. Clicks "Apply" only; it never advances or submits. */
export async function openApplicationForm(
  tabId: number,
  opts: {
    platform?: ATSPlatform;
    trigger: () => Promise<{ triggered: boolean; error?: string } | null>;
    /** Tab was just opened: let the page render before the first click, and keep looking for a late Apply button. */
    freshTab?: boolean;
    onStage?: (stage: 'opening' | 'choice') => void;
    signal?: AbortSignal;
  },
): Promise<OpenFormResult> {
  const { platform, trigger, freshTab = false, onStage, signal } = opts;
  const auth = (s: PageState): OpenFormResult | null =>
    s.status.stepSignature === 'auth-required' && s.status.error
      ? { ready: false, authRequired: true, triggered: false, error: s.status.error }
      : null;

  let lastError: string | undefined;
  let announced = false;
  let nextAttempt = 0;
  const first = await pollUntil<OpenFormResult | null>(
    async () => {
      const s = await readPageState(tabId, platform);
      if (!s) return null;
      const authResult = auth(s);
      if (authResult) return authResult;
      const settled = isSettled(s);
      if (s.status.ready) return !freshTab || settled ? { ready: true, triggered: false } : null;
      if (!settled && (freshTab || !s.loaded)) return null;
      // A miss means nothing was clicked, so looking again for a button that renders late is safe.
      if (Date.now() < nextAttempt) return null;
      nextAttempt = Date.now() + 250;
      if (!announced) {
        announced = true;
        onStage?.('opening');
      }
      const res = await trigger();
      if (res?.triggered) return { ready: false, triggered: true };
      lastError = res?.error ?? lastError;
      return !freshTab || s.quietMs >= 4000 ? { ready: false, triggered: false, error: lastError } : null;
    },
    { timeoutMs: freshTab ? 8000 : 4000, signal },
  );
  if (!first) return { ready: false, triggered: false, error: lastError };
  if (!first.triggered) return first;

  let choiceClicked = false;
  const opened = await pollUntil<OpenFormResult | null>(
    async () => {
      const s = await readPageState(tabId, platform);
      if (!s) return null;
      const authResult = auth(s);
      if (authResult) return authResult;
      if (s.status.ready && isSettled(s)) return { ready: true, triggered: true };
      if (s.status.stepSignature === 'apply-choice-open' && !choiceClicked) {
        choiceClicked = true;
        onStage?.('choice');
        await trigger();
      }
      return null;
    },
    { timeoutMs: 8000, signal },
  );
  return opened ?? { ready: false, triggered: true };
}

/** After "Next" was pressed: waits until the next step has rendered, the review step is reached, or an error shows. */
export async function waitForNextStep(
  tabId: number,
  opts: { platform?: ATSPlatform; previousSignature?: string; signal?: AbortSignal },
): Promise<{ advanced: boolean; atFinalReview: boolean; error?: string }> {
  const start = Date.now();
  let changedAt = 0;
  const result = await pollUntil(
    async () => {
      const s = await readPageState(tabId, opts.platform);
      if (!s) return null;
      if (s.status.atFinalReview) return { advanced: true, atFinalReview: true };
      const changed = s.status.ready && s.status.stepSignature !== opts.previousSignature;
      if (!changed) {
        changedAt = 0;
        // An error left over from before the click is cleared by the page within a moment; only a lasting one counts.
        if (s.status.error && Date.now() - start >= 400) {
          return { advanced: false, atFinalReview: false, error: s.status.error };
        }
        return null;
      }
      changedAt ||= Date.now();
      const waited = Date.now() - changedAt;
      // A "Saving…" label changes the signature before the step does. Sites that reuse the same inputs for the next
      // step look the same, so this only holds things up for a few seconds.
      if (s.sameFields && waited < 3000) return null;
      // Pages that never go quiet (tickers, animations) still move on.
      return isSettled(s, 250) || waited >= 1500 ? { advanced: true, atFinalReview: false } : null;
    },
    { timeoutMs: 6500, signal: opts.signal },
  );
  return result ?? { advanced: false, atFinalReview: false };
}

/** Chrome stops an idle service worker after 30 s; a cheap API call now and then keeps a long run alive. */
export async function keepWorkerAlive<T>(run: () => Promise<T>): Promise<T> {
  const id = setInterval(() => void chrome.runtime.getPlatformInfo().catch(() => undefined), 20_000);
  try {
    return await run();
  } finally {
    clearInterval(id);
  }
}
