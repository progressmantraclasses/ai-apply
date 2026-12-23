/**
 * One place for everything about talking to an LLM over HTTP that is not a prompt: per-model tuning, response clean-up,
 * and the health memory that lets the fallback chain avoid slow or broken providers.
 */
import { createHash } from 'crypto';

export interface LlmResponse {
  ok: boolean;
  status: number;
  text(): Promise<string>;
  json(): Promise<unknown>;
}

type Body = Record<string, unknown>;

/** Reasoning models spend output tokens on thinking first; without this headroom the JSON gets cut off. */
const REASONING_HEADROOM = 1000;

const stripFence = (s: string): string =>
  s
    .replace(/^\s*<think>[\s\S]*?<\/think>\s*/i, '')
    .replace(/^\s*```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/, '')
    .trim();

/** Short-form writing and field mapping gain nothing from long hidden reasoning, and it costs seconds. */
export function tuneOpenAiBody(url: string, body: Body): Body {
  const model = String(body.model ?? '');
  if (!/^https:\/\/api\.groq\.com\//.test(url)) return body;
  const out: Body = { ...body };
  const cap = Number(body.max_tokens);
  if (/gpt-oss/i.test(model)) {
    out.reasoning_effort ??= 'low';
    // Strict JSON mode makes this model fail validation or ramble; prompts already ask for JSON and we parse loosely.
    delete out.response_format;
    if (cap) out.max_tokens = cap + REASONING_HEADROOM;
  } else if (/qwen3/i.test(model)) {
    out.reasoning_effort ??= 'none';
  }
  return out;
}

export function geminiThinking(model: string): Body | null {
  if (/^gemini-2\.5-flash/.test(model)) return { thinkingBudget: 0 };
  if (/^gemini-3(\.[0-5])?-flash/.test(model)) return { thinkingLevel: 'minimal' };
  if (/^gemini-3\.\d+-flash/.test(model)) return { thinkingLevel: 'low' };
  return null;
}

export function tuneGeminiBody(url: string, body: Body): Body {
  const model = decodeURIComponent(url.match(/\/models\/([^:/?]+)/)?.[1] ?? '');
  const thinkingConfig = geminiThinking(model);
  if (!thinkingConfig) return body;
  return { ...body, generationConfig: { thinkingConfig, ...((body.generationConfig as Body) ?? {}) } };
}

const wrap = (status: number, text: string): LlmResponse => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => text,
  json: async () => JSON.parse(text),
});

/**
 * Rate limits and overloads are counted per model, so a sibling model on the same key usually still answers.
 * Ordered by how well they did on our prompts.
 */
const GROQ_SIBLINGS = ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'];
const GEMINI_SIBLINGS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];

export function siblingRequests(url: string, init: RequestInit): Array<{ url: string; init: RequestInit; model: string }> {
  if (typeof init.body !== 'string') return [];
  const gemini = url.match(/^(https:\/\/generativelanguage\.googleapis\.com\/.*\/models\/)([^:/?]+)(:generateContent.*)$/);
  if (gemini) {
    const current = decodeURIComponent(gemini[2]);
    return [current, ...GEMINI_SIBLINGS.filter((m) => m !== current)].map((model) => ({ url: gemini[1] + encodeURIComponent(model) + gemini[3], init, model }));
  }
  if (/^https:\/\/api\.groq\.com\/openai\/v1\/chat\/completions/.test(url)) {
    const body = JSON.parse(init.body) as Body;
    // Vision and other special-purpose models have no text sibling.
    if (!GROQ_SIBLINGS.includes(String(body.model)) || /"image_url"/.test(init.body)) return [];
    return [String(body.model), ...GROQ_SIBLINGS.filter((m) => m !== body.model)].map((model) => ({
      url,
      init: { ...init, body: JSON.stringify({ ...body, model }) },
      model,
    }));
  }
  return [];
}

/** Drop-in for `fetch` in the provider classes. */
export async function llmFetch(url: string, init: RequestInit): Promise<LlmResponse> {
  const options = siblingRequests(url, init);
  if (options.length < 2) return sendOnce(url, init);
  const credential = JSON.stringify(init.headers ?? {});
  const keyed = options.map((o) => ({ ...o, key: healthKey('model', o.model, credential) }));
  const ready = keyed.filter((o) => !isCooling(o.key));
  let last: LlmResponse | null = null;
  for (const o of ready.length ? ready : keyed.slice(0, 1)) {
    const res = await sendOnce(o.url, o.init);
    if (res.ok) return res;
    // Keep the first error: it is about the model the user chose.
    last ??= res;
    if (![404, 429, 503].includes(res.status)) return res;
    coolModel(o.key, res.status, await res.text());
  }
  return last as LlmResponse;
}

/** Providers say how long to wait ("try again in 7.5s"); per-minute limits are over quickly. */
function coolModel(key: string, status: number, text: string, now = Date.now()): void {
  const m = text.match(/(?:try again in|retry in|"retryDelay":\s*")\s*(?:(\d+)m)?([\d.]+)(ms|s)/i);
  const hinted = m ? Number(m[1] ?? 0) * 60_000 + Number(m[2]) * (m[3].toLowerCase() === 'ms' ? 1 : 1000) : null;
  const wait = status === 404 ? 10 * 60_000 : Math.min(10 * 60_000, Math.max(1000, hinted ?? 20_000));
  slot(key).coolUntil = now + wait;
}

async function sendOnce(url: string, init: RequestInit): Promise<LlmResponse> {
  let body: Body | null = null;
  try {
    body = typeof init.body === 'string' ? (JSON.parse(init.body) as Body) : null;
  } catch {
    body = null;
  }
  if (!body) {
    const r = await fetch(url, init);
    return wrap(r.status, await r.text());
  }
  const isGemini = /:generateContent/.test(url);
  const tuned = isGemini ? tuneGeminiBody(url, body) : tuneOpenAiBody(url, body);
  const send = async (b: Body) => {
    const r = await fetch(url, { ...init, body: JSON.stringify(b) });
    // Test doubles often implement only json().
    const text = typeof r.text === 'function' ? await r.text() : JSON.stringify(await (r as Response).json());
    return { status: r.status ?? (r.ok ? 200 : 500), text };
  };

  let res = await send(tuned);
  if (res.status === 400 && tuned !== body) {
    // A model that does not know our tuning parameter must still work, just without the tuning.
    if (/reasoning_effort|thinking/i.test(res.text)) res = await send(body);
  }
  if (res.status === 400 && 'response_format' in tuned && /validate JSON|json_validate_failed|response_format/i.test(res.text)) {
    const { response_format: _drop, ...rest } = tuned;
    res = await send(rest);
  }
  if (res.status >= 200 && res.status < 300 && !isGemini) {
    try {
      const json = JSON.parse(res.text) as { choices?: Array<{ message?: { content?: unknown } }> };
      const msg = json.choices?.[0]?.message;
      if (msg && typeof msg.content === 'string') {
        msg.content = stripFence(msg.content);
        return wrap(res.status, JSON.stringify(json));
      }
    } catch {
      /* fall through with the raw text; the caller reports it */
    }
  }
  return wrap(res.status, res.text);
}

// ---------- provider health ----------

interface Health {
  /** Smoothed latency of successful calls. */
  ms: number | null;
  coolUntil: number;
}
const health = new Map<string, Health>();
const MAX_TRACKED = 500;

/** Keys are per provider, model and API key, so one user's bad key never cools down anyone else. */
export const healthKey = (provider: string, model: string, apiKey = ''): string =>
  `${provider}|${model}|${createHash('sha256').update(apiKey).digest('hex').slice(0, 12)}`;

function slot(key: string): Health {
  let h = health.get(key);
  if (!h) {
    if (health.size >= MAX_TRACKED) health.delete(health.keys().next().value as string);
    h = { ms: null, coolUntil: 0 };
    health.set(key, h);
  }
  return h;
}

export function recordSuccess(key: string, ms: number): void {
  const h = slot(key);
  h.ms = h.ms == null ? ms : h.ms * 0.7 + ms * 0.3;
  h.coolUntil = 0;
}

/** Only provider faults cool a provider down; a draft we rejected ourselves says nothing about its health. */
export function recordFailure(key: string, message: string, now = Date.now()): void {
  const status = Number(message.match(/HTTP (\d{3})/)?.[1]);
  const h = slot(key);
  if ([401, 403, 404].includes(status)) h.coolUntil = now + 5 * 60_000;
  else if (status === 429 || status >= 500) h.coolUntil = now + 45_000;
  else if (/timeout|timed out|aborted|fetch failed|ECONN|ENOTFOUND/i.test(message)) h.coolUntil = now + 90_000;
}

/** A call that was overtaken: remember at least how long it had already taken. */
export function recordSlow(key: string, ms: number): void {
  const h = slot(key);
  h.ms = Math.max(h.ms ?? 0, ms);
}

export const isCooling = (key: string, now = Date.now()): boolean => (health.get(key)?.coolUntil ?? 0) > now;
export const expectedMs = (key: string): number | null => health.get(key)?.ms ?? null;
export const resetHealth = (): void => health.clear();
