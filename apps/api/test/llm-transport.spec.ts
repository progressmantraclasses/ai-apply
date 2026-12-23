import { FallbackAIProvider, GeminiAIProvider, GroqAIProvider, MockAIProvider, type AIProvider } from '../src/ai/ai-provider';
import { isCooling, healthKey, llmFetch, recordFailure, resetHealth, tuneGeminiBody, tuneOpenAiBody } from '../src/ai/llm-transport';

const GROQ = 'https://api.groq.com/openai/v1/chat/completions';
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const chat = (content: string) => ({ choices: [{ message: { content } }] });

/** A provider that answers (or fails) after a delay. */
function fake(name: string, ms: number, result: unknown, id = name): AIProvider & { calls: number } {
  const p = new MockAIProvider() as unknown as Record<string, unknown>;
  Object.assign(p, { providerName: name, modelName: 'm', calls: 0 });
  Object.defineProperty(p, 'healthId', { value: id });
  p.isConfigured = () => true;
  p.generateJson = async () => {
    (p.calls as number)++;
    await new Promise((r) => setTimeout(r, ms));
    if (result instanceof Error) throw result;
    return { provider: name, model: 'm', data: result };
  };
  return p as unknown as AIProvider & { calls: number };
}
const ask = { system: 's', prompt: 'p' };

describe('llm transport', () => {
  const realFetch = global.fetch;
  beforeEach(() => resetHealth());
  afterEach(() => {
    global.fetch = realFetch;
  });

  it('gives reasoning models low effort, headroom and no strict JSON mode', () => {
    const out = tuneOpenAiBody(GROQ, { model: 'openai/gpt-oss-120b', max_tokens: 900, response_format: { type: 'json_object' } });
    expect(out).toMatchObject({ reasoning_effort: 'low', max_tokens: 1900 });
    expect(out).not.toHaveProperty('response_format');
  });

  it('leaves other endpoints and models untouched', () => {
    const body = { model: 'gpt-4o-mini', max_tokens: 900, response_format: { type: 'json_object' } };
    expect(tuneOpenAiBody('https://api.openai.com/v1/chat/completions', body)).toBe(body);
    const gem = { generationConfig: { temperature: 0.3 } };
    expect(tuneGeminiBody('https://x/v1beta/models/gemini-1.5-pro:generateContent', gem)).toBe(gem);
  });

  it('limits Gemini thinking with the setting each generation accepts', () => {
    const cfg = (m: string) => (tuneGeminiBody(`https://x/v1beta/models/${m}:generateContent`, {}).generationConfig as Record<string, unknown>).thinkingConfig;
    expect(cfg('gemini-2.5-flash')).toEqual({ thinkingBudget: 0 });
    expect(cfg('gemini-3.5-flash')).toEqual({ thinkingLevel: 'minimal' });
    expect(cfg('gemini-3.8-flash')).toEqual({ thinkingLevel: 'low' });
  });

  it('retries without tuning when a model rejects it, and strips code fences', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    global.fetch = jest.fn(async (_u: unknown, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return bodies.length === 1 ? reply(400, { error: 'reasoning_effort is not supported' }) : reply(200, chat('```json\n{"a":1}\n```'));
    }) as unknown as typeof fetch;
    const res = await llmFetch(GROQ, { method: 'POST', body: JSON.stringify({ model: 'openai/gpt-oss-20b' }) });
    expect(bodies[1]).not.toHaveProperty('reasoning_effort');
    expect(((await res.json()) as ReturnType<typeof chat>).choices[0].message.content).toBe('{"a":1}');
  });

  it('uses a sibling model when one is rate limited, and remembers it', async () => {
    const models: string[] = [];
    global.fetch = jest.fn(async (_u: unknown, init: RequestInit) => {
      const model = JSON.parse(String(init.body)).model as string;
      models.push(model);
      return model === 'openai/gpt-oss-120b' ? reply(429, { error: { message: 'Rate limit reached. Please try again in 7.5s.' } }) : reply(200, chat('{"a":1}'));
    }) as unknown as typeof fetch;
    const init = { method: 'POST', headers: { Authorization: 'Bearer k' }, body: JSON.stringify({ model: 'openai/gpt-oss-120b' }) };
    expect((await llmFetch(GROQ, init)).ok).toBe(true);
    expect((await llmFetch(GROQ, init)).ok).toBe(true);
    expect(models).toEqual(['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'qwen/qwen3.8-27b']);
  });

  it('reports the first error when every sibling is limited, and does not retry a bad key', async () => {
    let status = 429;
    let n = 0;
    const f = jest.fn(async () => reply(status, { error: `e${++n}` }));
    global.fetch = f as unknown as typeof fetch;
    const init = { method: 'POST', headers: { Authorization: 'Bearer k2' }, body: JSON.stringify({ model: 'openai/gpt-oss-20b' }) };
    expect(await (await llmFetch(GROQ, init)).text()).toContain('e1');
    expect(f).toHaveBeenCalledTimes(3);
    status = 401;
    await llmFetch(GROQ, { ...init, headers: { Authorization: 'Bearer k3' } });
    expect(f).toHaveBeenCalledTimes(4);
  });

  it('answers from the next provider while the first is stalled', async () => {
    const slow = fake('slow', 6000, { from: 'slow' });
    const fast = fake('fast', 20, { from: 'fast' });
    const t0 = Date.now();
    const out = await new FallbackAIProvider([slow, fast]).generateJson(ask);
    expect(out.data).toEqual({ from: 'fast' });
    expect(Date.now() - t0).toBeLessThan(2500);
  }, 10000);

  it('does not ask a second provider when the first is quick', async () => {
    const a = fake('a', 10, { ok: 1 });
    const b = fake('b', 10, { ok: 2 });
    expect((await new FallbackAIProvider([a, b]).generateJson(ask)).data).toEqual({ ok: 1 });
    expect(b.calls).toBe(0);
  });

  it('moves on at once after an error, then skips the broken provider', async () => {
    const bad = fake('bad', 5, new Error('bad HTTP 429: slow down'));
    const good = fake('good', 5, { ok: 1 });
    const chain = new FallbackAIProvider([bad, good]);
    await chain.generateJson(ask);
    await chain.generateJson(ask);
    expect(bad.calls).toBe(1);
    expect(good.calls).toBe(2);
  });

  it('still tries a cooling provider when it is the only one, and reports the real error', async () => {
    const bad = fake('bad', 5, new Error('bad HTTP 401: invalid key'));
    const chain = new FallbackAIProvider([bad]);
    await expect(chain.generateJson(ask)).rejects.toThrow('401');
    await expect(chain.generateJson(ask)).rejects.toThrow('401');
    expect(bad.calls).toBe(2);
  });

  it('reorders by measured speed only when adaptive', async () => {
    const a = fake('a', 300, { from: 'a' });
    const b = fake('b', 5, { from: 'b' });
    await new FallbackAIProvider([a]).generateJson(ask);
    await new FallbackAIProvider([b]).generateJson(ask);
    expect((await new FallbackAIProvider([a, b], true).generateJson(ask)).data).toEqual({ from: 'b' });
    expect((await new FallbackAIProvider([a, b]).generateJson(ask)).data).toEqual({ from: 'a' });
  });

  it('keeps health per API key, and ignores rejected drafts', () => {
    const mine = healthKey('groq', 'm', 'key-1');
    recordFailure(mine, 'groq HTTP 401: bad key');
    expect(isCooling(mine)).toBe(true);
    expect(isCooling(healthKey('groq', 'm', 'key-2'))).toBe(false);
    expect(mine).not.toContain('key-1');
    const draft = healthKey('groq', 'm', 'key-3');
    recordFailure(draft, 'AI draft contained unsupported claims');
    expect(isCooling(draft)).toBe(false);
    expect(new GroqAIProvider('k').healthId).not.toEqual(new GeminiAIProvider('k').healthId);
  });
});
