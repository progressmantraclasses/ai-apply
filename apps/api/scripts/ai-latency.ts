/**
 * Measures real provider latency with a small, synthetic prompt. Costs a few tokens; not part of the tests.
 *
 *   node --env-file=../../.env -r ts-node/register/transpile-only scripts/ai-latency.ts [runs]
 */
import { GeminiAIProvider, GroqAIProvider, NvidiaAIProvider, OpenAICompatibleProvider } from '../src/ai/ai-provider';

const system = 'You write short, truthful job outreach. Use only the facts given.';
const prompt = [
  'Facts:',
  '[f1] (experience) Software Engineer at Orbit: Built the order-sync service in Node.js and PostgreSQL, cutting sync latency by 40%.',
  '[f2] (project) LedgerLite: Expense tracker API with role-based access (Node.js, Redis).',
  'Job: Backend Engineer at Northwind. Payments APIs for small shops. Node.js, PostgreSQL, Docker.',
  'Write a 90 word email to the recruiter, Priya.',
  'Return ONLY JSON: {"subject": string, "body": string}.',
].join('\n');

async function main() {
  const runs = Number(process.argv[2] || 3);
  const providers = [
    new GeminiAIProvider(process.env.GEMINI_API_KEY || ''),
    new GroqAIProvider(process.env.GROQ_API_KEY || ''),
    new NvidiaAIProvider(process.env.NVIDIA_API_KEY || ''),
    new OpenAICompatibleProvider(process.env.OPENAI_API_KEY || '', process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1', 'openai'),
  ].filter((p) => p.isConfigured());
  await Promise.all(
    providers.map(async (p) => {
      const out: string[] = [];
      for (let i = 0; i < runs; i++) {
        const t = performance.now();
        try {
          await p.generateJson({ system, prompt, maxTokens: 900, temperature: 0.6, timeoutMs: 20000 });
          out.push(`${Math.round(performance.now() - t)}ms`);
        } catch (e) {
          out.push(`FAIL ${Math.round(performance.now() - t)}ms ${(e as Error).message.slice(0, 110).replace(/\s+/g, ' ')}`);
        }
      }
      console.log(`${p.providerName} / ${p.modelName}: ${out.join(' | ')}`);
    }),
  );
}
void main();
