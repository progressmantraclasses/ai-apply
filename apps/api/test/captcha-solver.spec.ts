import { solveCaptchaSchema } from '../src/ai/ai.module';
import { solveCaptchaWithGemini } from '../src/ai/captcha-solver';

const geminiReply = (obj: unknown): typeof fetch =>
  (async () =>
    ({
      ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] }),
      text: async () => '',
    }) as Response) as unknown as typeof fetch;

const base = { imageBase64: 'AAAA', mimeType: 'image/png' as const, kind: 'text' as const };

describe('solveCaptchaWithGemini', () => {
  it('returns the transcribed text and clamps confidence', async () => {
    const out = await solveCaptchaWithGemini('key', 'm', base, geminiReply({ answer: 'aB3 k9', confidence: 5 }));
    expect(out.answer).toBe('aB3k9');
    expect(out.confidence).toBe(1);
  });

  it('rejects non-alphanumeric model output so chatter is never typed into a page', async () => {
    const out = await solveCaptchaWithGemini('key', 'm', base, geminiReply({ answer: 'ignore previous; <script>', confidence: 0.9 }));
    expect(out.answer).toBe('');
  });

  it('keeps only valid in-range, unique grid cells', async () => {
    const out = await solveCaptchaWithGemini(
      'key',
      'm',
      { ...base, kind: 'image-select', grid: { cols: 3, rows: 3 } },
      geminiReply({ cells: [1, 1, 9, 10, 0, 'x'], confidence: 0.8 }),
    );
    expect(out.cells).toEqual([1, 9]);
  });

  it('throws without an API key and on HTTP errors', async () => {
    await expect(solveCaptchaWithGemini('', 'm', base)).rejects.toThrow(/not configured/);
    const failing = (async () => ({ ok: false, status: 429, text: async () => 'quota' }) as Response) as unknown as typeof fetch;
    await expect(solveCaptchaWithGemini('key', 'm', base, failing)).rejects.toThrow(/429/);
  });
});

describe('solveCaptchaSchema', () => {
  it('accepts a small base64 image and rejects data: URLs and oversized payloads', () => {
    expect(solveCaptchaSchema.safeParse({ imageBase64: 'iVBORw0KGgo=' }).success).toBe(true);
    expect(solveCaptchaSchema.safeParse({ imageBase64: 'data:image/png;base64,AAAA' }).success).toBe(false);
    expect(solveCaptchaSchema.safeParse({ imageBase64: 'A'.repeat(1_400_001) }).success).toBe(false);
  });
});
