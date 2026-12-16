/**
 * Humanizer: deterministic checks + light automatic fixes so text reads like a person wrote it.
 * Prompts carry the style guidance; this module enforces it.
 */

export interface StyleReport {
  ok: boolean;
  /** Banned / AI-tell phrases found. */
  phrases: string[];
  /** Structural problems (rhythm, repeated openers, too many em dashes...). */
  structure: string[];
  /** Openers that repeat something the user already sent. */
  repeatedOpeners: string[];
}

/** Phrases that read as boilerplate or as typical AI output. Matched case-insensitively as whole words. */
export const BASE_BANNED_PHRASES: string[] = [
  'i hope this (?:email|message|note) finds you well',
  'i hope you are doing well',
  'i am writing to express my (?:interest|enthusiasm)',
  'i am (?:very |truly |deeply )?passionate about',
  'i am excited to (?:apply|announce)',
  'i would welcome the opportunity',
  'dynamic (?:team|environment|professional)',
  'fast-paced (?:environment|world)',
  "in today's (?:fast-paced|competitive|digital|ever-changing)",
  'results-driven',
  'detail-oriented',
  'team player',
  'self-starter',
  'go-getter',
  'think outside the box',
  'proven track record',
  'rich experience',
  'extensive experience in a variety of',
  'leverage(?:d|s|ing)?',
  'spearhead(?:ed|s|ing)?',
  'delve(?:d|s)?',
  'tapestry',
  'testament to',
  'unlock(?:ed|s|ing)? (?:the )?potential',
  'cutting-edge',
  'game-changer',
  'synerg(?:y|ies|ize)',
  'seamless(?:ly)?',
  'robust solutions?',
  'passion for (?:innovation|technology)',
  'esteemed (?:company|organization|organisation)',
  'to whom it may concern',
  'please find (?:attached|enclosed)',
  'kindly (?:consider|revert)',
  'looking forward to hearing from you at your earliest convenience',
  'thank you for your time and consideration',
  'furthermore',
  'moreover',
  'in conclusion',
  'it is worth noting',
  'rest assured',
];

const compilePhrases = (extra: string[] = []): RegExp[] =>
  [...BASE_BANNED_PHRASES, ...extra.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))].map(
    (p) => new RegExp(String.raw`(?<![a-z])${p}(?![a-z])`, 'i'),
  );

const sentences = (text: string): string[] =>
  text
    .replace(/\n+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length;

/** First 4 words, lower-cased, used to compare openings across messages. */
export function openerOf(text: string): string {
  const firstLine = (text || '').split(/\n+/).find((l) => l.trim() && !/^(hi|hello|dear|hey)\b[^.!?]{0,40}[,!]?$/i.test(l.trim())) ?? '';
  return firstLine
    .toLowerCase()
    .replace(/[^a-z0-9' ]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 4)
    .join(' ');
}

export interface StyleOptions {
  /** User-specific banned phrases (plain text, escaped automatically). */
  bannedPhrases?: string[];
  /** Recent messages the user already sent/generated, to avoid reusing the same opener. */
  recentMessages?: string[];
  /** Check rhythm (needs >= 4 sentences to be meaningful). Default true. */
  checkRhythm?: boolean;
}

export function checkStyle(text: string, opts: StyleOptions = {}): StyleReport {
  const phrases: string[] = [];
  for (const re of compilePhrases(opts.bannedPhrases)) {
    const m = text.match(re);
    if (m) phrases.push(m[0].toLowerCase());
  }

  const structure: string[] = [];
  const sents = sentences(text);
  if (opts.checkRhythm !== false && sents.length >= 4) {
    const lens = sents.map(wordCount);
    const mean = lens.reduce((a, b) => a + b, 0) / lens.length;
    const variance = lens.reduce((a, b) => a + (b - mean) ** 2, 0) / lens.length;
    // Monotone rhythm (every sentence about the same length) is a strong "machine" signal.
    if (Math.sqrt(variance) < 3 && lens.length >= 5) structure.push('sentence lengths are too uniform');
    let run = 0;
    for (const s of sents) {
      run = /^I\b/.test(s) ? run + 1 : 0;
      if (run >= 3) {
        structure.push('three sentences in a row start with "I"');
        break;
      }
    }
  }
  const dashes = (text.match(/—|--/g) ?? []).length;
  if (dashes > 2) structure.push('too many em dashes');
  if (/\b(\w+), (\w+),? and (\w+)\b[^.]*\b(\w+), (\w+),? and (\w+)\b/.test(text)) structure.push('repeated "A, B and C" lists');
  if (/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(text)) structure.push('contains emoji');
  if ((text.match(/!/g) ?? []).length > 1) structure.push('too many exclamation marks');

  const repeatedOpeners: string[] = [];
  const mine = openerOf(text);
  if (mine.split(' ').length >= 3) {
    for (const prev of opts.recentMessages ?? []) {
      if (openerOf(prev) === mine) {
        repeatedOpeners.push(mine);
        break;
      }
    }
  }

  return { ok: phrases.length === 0 && structure.length === 0 && repeatedOpeners.length === 0, phrases, structure, repeatedOpeners };
}

/** Safe mechanical clean-ups that never change meaning. */
export function autoClean(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\s+—\s+/g, ', ')
    .replace(/(\w)—(\w)/g, '$1, $2')
    .replace(/\.{4,}/g, '...')
    .replace(/ +([,.!?;:])/g, '$1')
    .trim();
}

/** Plain-word swaps for resume bullets, where a rewrite call is not worth it. Meaning-preserving only. */
const WORD_SWAPS: Array<[RegExp, string]> = [
  [/\bleverag(?:ed|es|ing)\b/gi, 'used'],
  [/\bspearhead(?:ed|s|ing)?\b/gi, 'drove'],
  [/\butili[sz](?:ed|es|ing)\b/gi, 'used'],
  [/\bseamless(?:ly)?\b/gi, 'smooth'],
  [/\brobust\b/gi, 'reliable'],
  [/\bcutting-edge\b/gi, 'modern'],
  [/\bdelve(?:d|s)? into\b/gi, 'looked into'],
];

export function simplifyWords(text: string): string {
  let out = text;
  for (const [re, to] of WORD_SWAPS) out = out.replace(re, (m) => (m[0] === m[0].toUpperCase() ? to[0].toUpperCase() + to.slice(1) : to));
  return out;
}

/** Style guidance block shared by every prose prompt (email, cover letter, long answers). */
export function styleGuide(voice: string | undefined, opts: { bannedPhrases?: string[]; sample?: string[] } = {}): string {
  const voices: Record<string, string> = {
    professional: 'polite, direct and confident; full sentences; no slang',
    friendly: 'warm and conversational, like a capable peer; contractions are fine',
    direct: 'plain and brisk; short sentences; say the point first',
    'warm-concise': 'warm but economical; every sentence earns its place',
  };
  const lines = [
    'WRITING STYLE (follow strictly):',
    `- Voice: ${voices[voice ?? ''] ?? voices.professional}.`,
    '- Write like the candidate typing this themselves: first person, specific, natural. Mix short and longer sentences.',
    '- Prefer concrete nouns and verbs over adjectives. Name the real project, tool, number or outcome instead of praising it.',
    '- Never use clichés or filler: no "I hope this finds you well", "passionate", "leverage", "spearheaded", "proven track record", "team player", "fast-paced", "dynamic", "synergy", "furthermore/moreover".',
    '- Do not start three sentences in a row with "I". Avoid em dashes and lists of exactly three adjectives.',
    '- No emojis. At most one exclamation mark. No placeholders in brackets.',
  ];
  if (opts.bannedPhrases?.length) lines.push(`- Also avoid these phrases the candidate dislikes: ${opts.bannedPhrases.slice(0, 20).join('; ')}.`);
  if (opts.sample?.length) {
    lines.push(
      "- Match the rhythm and word choice of the candidate's own writing below (do NOT copy its facts):",
      ...opts.sample.slice(0, 3).map((s, i) => `  Sample ${i + 1}: ${JSON.stringify(s.slice(0, 900))}`),
    );
  }
  return lines.join('\n');
}

/** Builds a short critique string for a repair call. */
export function styleCritique(r: StyleReport): string {
  const parts: string[] = [];
  if (r.phrases.length) parts.push(`remove or rephrase these phrases: ${r.phrases.join(', ')}`);
  if (r.structure.length) parts.push(`fix: ${r.structure.join('; ')}`);
  if (r.repeatedOpeners.length) parts.push(`open differently than "${r.repeatedOpeners[0]}..." (the candidate already used that opener recently)`);
  return parts.join('. ');
}
