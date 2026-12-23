/**
 * Grounding checker v2. Verifies that generated text only states things the candidate's data supports.
 *
 * Layers (cheap first):
 *  1. numbers   - exact token match (not substring), units kept ("40%" is not "4")
 *  2. skills    - alias aware ("Postgres" == "PostgreSQL"), technical categories only
 *  3. claims    - leadership / ownership / scale verbs need support in the data
 *  4. entities  - "at/joined/from <Capitalised Name>" must be a known employer, school or the target company
 */
import { type FactBank, norm, numberTokens } from './fact-bank';
import { bankHasSkill } from './fact-bank';
import { extractSkills, extractTechSkills } from './skills';

export type IssueKind = 'number' | 'skill' | 'claim' | 'entity';

export interface GroundingIssue {
  kind: IssueKind;
  /** The offending text as it appears in the draft. */
  text: string;
  severity: 'error' | 'warn';
  message: string;
}

export interface GroundingReport {
  ok: boolean;
  issues: GroundingIssue[];
  /** Convenience: texts of error-level issues. */
  unsupported: string[];
}

export interface GroundingOptions {
  /** Names that are allowed to appear (target company, recruiter, role title). */
  allowNames?: string[];
  /** Free text (JD, recruiter post) whose numbers / names may be echoed. Skills from here are NOT auto-allowed. */
  contextText?: string;
  /** Allow tech skills that only appear in the context (e.g. a cover letter praising the company's stack). Default false. */
  allowContextSkills?: boolean;
  /** Single digits and small counts are not policed by default. */
  policeSmallNumbers?: boolean;
}

/** Verb classes: draft uses one of `draft` -> the data must contain one of `support`. */
const CLAIM_CLASSES: Array<{ name: string; draft: RegExp; support: RegExp }> = [
  {
    name: 'led / managed a team',
    draft: /\b(led|lead|leading|managed|managing|headed|supervised|directed)\s+(?:a\s+|an\s+|the\s+|my\s+)?(?:\w+\s+){0,2}(team|engineers|developers|interns|people|squad|group|department)\b/i,
    support: /\b(?:led|lead(?:er|ers|ing|ership)?|manag(?:ed|er|ing)|headed|head of|supervis\w*|directed|team lead|tech lead|mentor\w*)\b/i,
  },
  {
    name: 'founded / owned',
    draft: /\b(founded|co-founded|cofounded|started (?:my|a) (?:own )?(?:company|startup))\b/i,
    support: /\b(?:founder|founded|co-?found\w*|ceo|started (?:a|my|our))\b/i,
  },
  {
    name: 'architected / designed at scale',
    draft: /\b(architected|designed (?:and )?(?:built )?the (?:entire|whole|complete))\b/i,
    support: /\b(?:architect\w*|designed)\b/i,
  },
  {
    name: 'scale (users / requests)',
    draft: /\b(?:scaled|serving|serve[sd]?|handling|handled|supporting)\s+(?:to\s+)?(?:over\s+|more than\s+)?[\d.,]+\s?[kKmMbB]?\+?\s+(?:users|customers|requests|rps|qps|transactions|records)/i,
    support: /[\d.,]+\s?[kKmMbB]?\+?\s+(?:users|customers|requests|rps|qps|transactions|records)/i,
  },
  {
    name: 'awarded / ranked',
    draft: /\b(won|awarded|ranked|top\s+\d+|first place|winner)\b/i,
    support: /\b(?:won|award\w*|ranked|rank|winner|prize|hackathon|top\s+\d+|first place|scholarship)\b/i,
  },
];

/** Capitalised entity after a preposition that usually introduces an employer / school. */
const ENTITY_WORD = String.raw`[A-Z][\w&'-]*(?:\.[A-Za-z][\w&'-]*)*`;
const ENTITY_RE = new RegExp(String.raw`\b(?:[Aa]t|[Jj]oined|[Ff]rom|[Ww]ith|[Ff]or)\s+(${ENTITY_WORD}(?:\s+(?:${ENTITY_WORD}|of|&)){0,3})`, 'g');
const ENTITY_STOP = new Set(
  [
    'i',
    'my',
    'the',
    'your',
    'our',
    'this',
    'that',
    'monday',
    'tuesday',
    'wednesday',
    'thursday',
    'friday',
    'saturday',
    'sunday',
    'january',
    'february',
    'march',
    'april',
    'may',
    'june',
    'july',
    'august',
    'september',
    'october',
    'november',
    'december',
    'best',
    'regards',
    'thanks',
    'thank',
    'hi',
    'hello',
    'dear',
    'linkedin',
    'github',
  ].map((x) => x.toLowerCase()),
);

/** Whole-word phrase containment ("go" is not inside "google"). */
const hasPhrase = (hay: string, needle: string): boolean => ` ${hay} `.includes(` ${needle} `);

const sentencesOf = (text: string): string[] => text.split(/(?<=[.!?])\s+|\n+/).filter((s) => s.trim());

export function checkGrounding(text: string, bank: FactBank, opts: GroundingOptions = {}): GroundingReport {
  const issues: GroundingIssue[] = [];
  const allowNames = (opts.allowNames ?? []).map(norm).filter(Boolean);
  const contextNumbers = new Set(numberTokens(opts.contextText || ''));

  // 1) numbers
  for (const raw of numberTokens(text)) {
    const bare = raw.replace(/[%kmbx+]/g, '');
    const isMetric = /[%kmbx+]$/.test(raw) || bare.includes('.') || bare.length >= 2;
    if (!isMetric && !opts.policeSmallNumbers) continue;
    // Calendar years are only policed when they are not in the data or context.
    if (bank.numbers.has(raw) || bank.numbers.has(bare) || contextNumbers.has(raw) || contextNumbers.has(bare)) continue;
    issues.push({
      kind: 'number',
      text: raw,
      severity: 'error',
      message: `Number "${raw}" is not in the candidate's data`,
    });
  }

  // 2) technical skills
  const contextSkills = opts.allowContextSkills ? new Set(extractTechSkills(opts.contextText || '')) : new Set<string>();
  for (const skill of extractTechSkills(text)) {
    if (bankHasSkill(bank, skill) || contextSkills.has(skill)) continue;
    // A skill that equals an allowed name (the company is literally called "Redis") is not a claim.
    if (allowNames.includes(norm(skill))) continue;
    issues.push({
      kind: 'skill',
      text: skill,
      severity: 'error',
      message: `"${skill}" is not listed in the candidate's skills or experience`,
    });
  }

  // 3) claim verbs
  for (const cls of CLAIM_CLASSES) {
    const m = text.match(cls.draft);
    if (m && !cls.support.test(bank.corpus)) {
      issues.push({ kind: 'claim', text: m[0], severity: 'error', message: `Unsupported claim: ${cls.name}` });
    }
  }

  // 4) entities
  const seen = new Set<string>();
  for (const m of text.matchAll(ENTITY_RE)) {
    // "At Google I led...": the pronoun after the name is not part of it.
    const name = m[1].trim().replace(/[.,;:]+$/, '').replace(/\s+I$/, '');
    const key = norm(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const first = key.split(' ')[0];
    if (ENTITY_STOP.has(first)) continue;
    if (allowNames.some((a) => hasPhrase(a, key) || hasPhrase(key, a))) continue;
    if ([...bank.entities].some((e) => hasPhrase(e, key) || hasPhrase(key, e))) continue;
    if (hasPhrase(bank.corpus, key)) continue;
    // A known skill/tool name after "with" ("with Docker") is handled by the skill layer.
    if (extractSkills(name).length) continue;
    // Only multi-word or clearly company-shaped names are errors; single capitalised words get a warning.
    issues.push({
      kind: 'entity',
      text: name,
      severity: key.includes(' ') ? 'error' : 'warn',
      message: `"${name}" is not an employer, school, project or the target company`,
    });
  }

  const errors = issues.filter((i) => i.severity === 'error');
  return { ok: errors.length === 0, issues, unsupported: errors.map((i) => i.text) };
}

/**
 * Auto-repair: remove sentences that contain error-level issues. Returns the cleaned text and what was removed.
 * Callers decide whether the remainder is still long enough to use.
 */
export function dropUnsupportedSentences(text: string, report: GroundingReport): { text: string; removed: string[] } {
  const bad = report.issues.filter((i) => i.severity === 'error').map((i) => i.text.toLowerCase());
  if (!bad.length) return { text, removed: [] };
  const paragraphs = text.split(/\n{2,}/);
  const removed: string[] = [];
  const kept = paragraphs
    .map((p) => {
      const sents = sentencesOf(p);
      const ok = sents.filter((s) => {
        const low = s.toLowerCase();
        const hit = bad.some((b) => low.includes(b));
        if (hit) removed.push(s.trim());
        return !hit;
      });
      return ok.join(' ');
    })
    .filter(Boolean);
  return { text: kept.join('\n\n'), removed };
}

// ---------- embellishment ----------

/** Concrete things a person says they did, or that happened because of it. */
const DID =
  /\b(?:built|build|building|designed|designing|implement(?:ed|ing)|develop(?:ed|ing)|creat(?:ed|ing)|wrote|engineered|deliver(?:ed|ing)|guid(?:ed|ing)|taught|teaching|add(?:ed|ing)|introduc(?:ed|ing)|handl(?:ed|ing)|optimi[sz](?:ed|ing)|refactor(?:ed|ing)|migrat(?:ed|ing)|automat(?:ed|ing)|integrat(?:ed|ing)|deploy(?:ed|ing)|launch(?:ed|ing)|test(?:ed|ing)|analy[sz](?:ed|ing)|organi[sz](?:ed|ing)|train(?:ed|ing)|negotiat(?:ed|ing)|reduc(?:ed|ing)|cut|cutting|increas(?:ed|ing)|improv(?:ed|ing)|boost(?:ed|ing)|sav(?:ed|ing)|eliminat(?:ed|ing)|prevent(?:ed|ing)|allow(?:ed|ing)|enabl(?:ed|ing)|caus(?:ed|ing)|resolv(?:ed|ing)|fix(?:ed|ing)|collaborat(?:ed|ing)|partner(?:ed|ing))\b/gi;

/** Words that carry no checkable detail. */
const VAGUE = new Set(
  'about across actually after again all along also always another any around because been before being best better both bring clean clear closely code could data day deliver different directly each easier effective efficient end entire even every everything experience fast faster few first focus fully further good great hands have help helped here high how idea impact important into its just keep kept key kind large learned less level like made main make many matter more most much need needed needs new next nothing now one only other out over own part people performance personally problem process product project quality quickly real really reliable result right role same service several similar simple small solution some something still such system than that them then there these thing things think time tool two under until user users very want well were what when where which while who why will within without would years'.split(
    ' ',
  ),
);

const root = (w: string): string => {
  const t = w.replace(/(?:isation|ization|ations?|ments?|ings?|ised|ized|ies|ed|es|s|e)$/, '');
  return (t.length >= 3 ? t : w).slice(0, 6);
};
const roots = (text: string): string[] =>
  norm(text)
    .split(/[\s/-]+/)
    .map((t) => t.replace(/^[.]+|[.]+$/g, ''))
    .filter((t) => t.length > 3 && !/\d/.test(t) && !VAGUE.has(t))
    .map(root);

/** Plans, hopes and interests: nothing here claims that something happened. */
const FORWARD =
  /\b(?:look(?:ing)? forward|(?:am|I'm|I’m) (?:\w+ )?(?:eager|ready|excited|keen|confident|happy|available|interested|looking)|(?:I|I'd|I’d) (?:would|will|can|could|want|hope|plan)|I(?:'|’)(?:d|ll)|would (?:love|like|welcome|bring))\b|^\W*(?:would|could you|are you)\b/i;

/**
 * Finds sentences that add believable details the candidate never gave ("introduced indexing strategies", "reducing
 * support tickets"). Numbers and tools are caught above; this catches invented actions and outcomes in plain words.
 */
export function findEmbellishments(text: string, bank: FactBank, opts: { contextText?: string; companyNames?: string[]; ownWords?: string } = {}): string[] {
  const known = new Set(roots(`${bank.corpus} ${opts.ownWords ?? ''}`));
  const context = new Set(roots(opts.contextText ?? ''));
  const names = (opts.companyNames ?? []).map(norm).filter(Boolean);
  const bad: string[] = [];
  for (const sentence of sentencesOf(text)) {
    // Plans and hopes are not claims about the past.
    if (/\?\s*$/.test(sentence) || FORWARD.test(sentence)) continue;
    // Echoing the job description is fine only where the sentence is about the company or the role.
    const aboutThem = /\b(your|you|role|position)\b/i.test(sentence) || names.some((n) => hasPhrase(norm(sentence), n));
    const verbs = [...sentence.matchAll(DID)];
    let details = 0;
    let unknown = 0;
    for (let i = 0; i < verbs.length; i++) {
      const from = (verbs[i].index ?? 0) + verbs[i][0].length;
      const object = sentence.slice(from, verbs[i + 1]?.index ?? sentence.length).split(/[,;:]|\b(?:so that|because|while|but)\b/)[0];
      const words = roots(object);
      const missing = words.filter((w) => !known.has(w) && !(aboutThem && context.has(w)));
      details += words.length;
      unknown += missing.length;
    }
    if (unknown >= 2 && unknown / details > 0.5) bad.push(sentence.trim());
  }
  return bad;
}

export type EmbellishmentOptions = NonNullable<Parameters<typeof findEmbellishments>[2]>;

/** Where a sentence that is true so far tends to grow an invented ending. */
const TAIL =
  /,\s+(?:which|allowing|enabling|ensuring|delivering|guiding|teaching|improving|reducing|increasing|boosting|streamlining|simplifying|making|helping|giving|leading|resulting|eliminating|saving|supporting|keeping|and (?:improv|reduc|increas|boost|streamlin|simplif|help|allow|enabl|ensur)\w+)\b|\s+(?:to (?:make|ensure|simplify|improve|enable|allow|support|reduce|increase|streamline|guarantee)|and (?:improv|reduc|increas|boost|streamlin|simplif|help|allow|enabl|ensur|optimi[sz])\w+)\b/gi;

/**
 * Takes invented details out: "..., cutting latency by 40% and improving shop reliability" keeps its true part, and a
 * sentence that is invented throughout is dropped.
 */
export function removeInvented(text: string, bank: FactBank, opts: EmbellishmentOptions = {}): string {
  const known = new Set(roots(`${bank.corpus} ${opts.ownWords ?? ''}`));
  const context = new Set(roots(opts.contextText ?? ''));
  const names = (opts.companyNames ?? []).map(norm).filter(Boolean);
  const trimmed = text
    .split(/\n{2,}/)
    .map((p) => {
      let out = p;
      for (const sentence of sentencesOf(p)) {
        if (/\?\s*$/.test(sentence) || FORWARD.test(sentence)) continue;
        for (const m of sentence.matchAll(TAIL)) {
          const at = m.index ?? 0;
          if (at < 25) continue;
          const tail = sentence.slice(at);
          // "Northwind builds payments APIs, which caught my eye" is an opinion about them, not a claim about the past.
          const aboutThem = /\b(your|you|role|position)\b/i.test(tail) || names.some((n) => hasPhrase(norm(sentence), n));
          if (aboutThem) continue;
          const words = roots(tail);
          const missing = words.filter((w) => !known.has(w) && !context.has(w));
          if (missing.length < 2 || missing.length / words.length <= 0.5) continue;
          out = out.replace(sentence.trim(), `${sentence.slice(0, at).trim().replace(/[,;:]$/, '')}.`);
          break;
        }
      }
      return out;
    })
    .join('\n\n');
  const invented = new Set(findEmbellishments(trimmed, bank, opts));
  // "The project ..." makes no sense once the sentence that introduced the project is gone.
  const all = sentencesOf(trimmed).map((s) => s.trim());
  all.forEach((s, i) => {
    if (i > 0 && invented.has(all[i - 1]) && /^(?:The|This|That|These) (?:project|service|system|work|tool|activit)|^It\b/i.test(s)) invented.add(s);
  });
  return withoutSentences(trimmed, [...invented]);
}

/** Removes whole sentences, keeping paragraph breaks. */
export function withoutSentences(text: string, remove: string[]): string {
  const drop = new Set(remove);
  return text
    .split(/\n{2,}/)
    .map((p) => sentencesOf(p).filter((s) => !drop.has(s.trim())).join(' '))
    .filter(Boolean)
    .join('\n\n');
}
