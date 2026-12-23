/**
 * Draft requests for the outreach screen: identical requests share one call while it runs and reuse its answer for a
 * few minutes, so opening the screen can prepare the instant draft and the click finds it ready.
 */
export interface DraftRequest {
  channel: 'EMAIL' | 'LINKEDIN';
  intent?: 'COLD' | 'FOLLOW_UP' | 'REPLY';
  profileId?: string;
  roleTitle?: string;
  company?: string;
  recruiterName?: string;
  contextKind: 'JD' | 'POST' | 'NONE';
  context?: string;
  conversation?: Array<{ from: 'me' | 'them'; text: string }>;
  variant?: 'dm' | 'note';
  maxChars?: number;
  instant?: boolean;
}

export interface DraftStore<T> {
  get(req: DraftRequest, opts?: { fresh?: boolean }): Promise<T>;
  /** The finished answer for this request, when there is one. */
  peek(req: DraftRequest): T | undefined;
  clear(): void;
}

const MAX_ENTRIES = 40;

export function createDraftStore<T>(send: (req: DraftRequest) => Promise<T>, ttlMs = 5 * 60_000, now: () => number = Date.now): DraftStore<T> {
  const entries = new Map<string, { at: number; promise: Promise<T>; value?: T; done: boolean }>();
  // JSON.stringify drops undefined fields, so "no company" and "company: undefined" are the same request.
  const keyOf = (req: DraftRequest) => JSON.stringify(Object.fromEntries(Object.entries(req).sort(([a], [b]) => a.localeCompare(b))));
  const live = (key: string) => {
    const e = entries.get(key);
    return e && (!e.done || now() - e.at < ttlMs) ? e : undefined;
  };
  return {
    get(req, opts = {}) {
      const key = keyOf(req);
      const hit = live(key);
      // `fresh` asks for a new draft, but a double click still shares the call that is already running.
      if (hit && !(opts.fresh && hit.done)) return hit.promise;
      const entry: { at: number; promise: Promise<T>; value?: T; done: boolean } = { at: now(), promise: send(req), done: false };
      entries.delete(key);
      entries.set(key, entry);
      entry.promise.then(
        (value) => {
          entry.value = value;
          entry.at = now();
          entry.done = true;
        },
        () => {
          if (entries.get(key) === entry) entries.delete(key);
        },
      );
      while (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value as string);
      return entry.promise;
    },
    peek: (req) => live(keyOf(req))?.value,
    clear: () => entries.clear(),
  };
}

/** What the message is for, from the chat the user agreed to share. */
export function intentFromChat(messages: Array<{ from: 'me' | 'them'; text: string }>): 'COLD' | 'FOLLOW_UP' | 'REPLY' {
  const last = messages[messages.length - 1];
  if (!last) return 'COLD';
  return last.from === 'them' ? 'REPLY' : 'FOLLOW_UP';
}
