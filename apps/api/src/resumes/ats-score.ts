import type { ParsedResumeData } from '@applypilot/shared-types';
import { bulletsOf, resumeToText } from './resume-render';
import { type JobKeywords, jobKeywords, stem } from '../ai/quality/jd-brief';
import { canonicalSkill, extractSkills, sameSkill } from '../ai/quality/skills';
import { tokenize } from '../ai/quality/fact-bank';

/**
 * Transparent ATS-style estimate (0-100). No real ATS publishes its formula, so this is a proxy built from what
 * they are known to reward: JD keyword coverage, a matching title, standard sections, parseable structure and
 * bullets that start with an action and carry results. Every point is explained in `breakdown`.
 */

export interface AtsBreakdownItem {
  key: 'keywords' | 'title' | 'sections' | 'format' | 'content';
  label: string;
  score: number;
  max: number;
  notes: string[];
}

export interface AtsReport {
  score: number;
  breakdown: AtsBreakdownItem[];
  keywords: {
    mustHaveMatched: string[];
    mustHaveMissing: string[];
    niceMatched: string[];
    niceMissing: string[];
    coveragePct: number;
  };
  /** Concrete next steps, most valuable first. */
  tips: string[];
  hasJd: boolean;
}

const ACTION_VERBS = new Set(
  `built developed designed implemented created led managed improved reduced increased optimized optimised launched delivered automated migrated integrated architected maintained wrote shipped analyzed analysed deployed configured tested debugged refactored scaled streamlined collaborated mentored owned drove initiated established coordinated resolved trained conducted presented negotiated generated achieved secured supported organized organised produced researched evaluated redesigned simplified accelerated cut grew won secured reviewed documented tracked trained taught planned prepared processed handled sourced hired onboarded recruited audited reconciled filed budgeted forecasted sold closed upsold marketed promoted edited published supervised guided coached advised assisted operated monitored inspected repaired installed assembled treated administered counselled scheduled arranged hosted ran set introduced replaced rewrote ported containerised containerized modelled modeled visualised visualized cleaned extracted scraped published extended added fixed made used served`.split(
    /\s+/,
  ),
);
const isAction = (w: string) => ACTION_VERBS.has(w) || (w.length > 5 && /(?:ated|ised|ized|ified|ened|ented|ished|osed|ured)$/.test(w));
const BUZZ = /(team player|hard[- ]working|results[- ]driven|detail[- ]oriented|self[- ]starter|go[- ]getter|passionate|synergy|think outside the box)/gi;
const METRIC = /\d[\d,.]*\s?(%|x\b|[kKmMbB]\b|\+|users|customers|requests|ms\b|seconds|hours|days|\$|₹|lpa)|\b(?:by|to|from|over|under)\s+\d/;

const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));
const pct = (num: number, den: number) => (den ? num / den : 0);

export function scoreAts(data: Partial<ParsedResumeData>, jdText?: string | null, targetTitle?: string | null): AtsReport {
  const text = resumeToText(data);
  const resumeSkills = new Set<string>([
    ...(data.skills ?? []),
    ...(data.projects ?? []).flatMap((p) => p.technologies ?? []),
    ...extractSkills(text),
  ]);
  const resumeStems = new Set((text.match(/[A-Za-z][A-Za-z&/-]{2,}/g) ?? []).map(stem));
  // Words taken from the JD itself (fields the skill list does not cover) match on the word stem.
  const hasSkill = (k: string) => [...resumeSkills].some((s) => sameSkill(s, k)) || (!canonicalSkill(k) && resumeStems.has(stem(k)));
  const hasJd = Boolean(jdText && jdText.trim().length > 40);
  const tips: string[] = [];
  const breakdown: AtsBreakdownItem[] = [];

  // ---- 1. keywords (40) -------------------------------------------------------------------------------------
  const kw = hasJd ? jobKeywords(jdText) : ({ mustHave: [], niceToHave: [], all: [], counts: {}, approximate: false } as JobKeywords);
  const mustMatched = kw.mustHave.filter(hasSkill);
  const mustMissing = kw.mustHave.filter((k) => !hasSkill(k));
  const niceMatched = kw.niceToHave.filter(hasSkill);
  const niceMissing = kw.niceToHave.filter((k) => !hasSkill(k));
  const keywordMax = hasJd ? 40 : 0;
  let keywordScore = 0;
  const kwNotes: string[] = [];
  if (hasJd) {
    const must = pct(mustMatched.length, kw.mustHave.length || 1);
    const nice = kw.niceToHave.length ? pct(niceMatched.length, kw.niceToHave.length) : 1;
    keywordScore = 40 * (kw.mustHave.length ? must * 0.85 + nice * 0.15 : 1);
    kwNotes.push(`${mustMatched.length}/${kw.mustHave.length} must-have keywords found`);
    if (kw.approximate) kwNotes.push("Keywords taken from the job description's own wording");
    if (!kw.mustHave.length) kwNotes.push('This job description names no specific skills to match');
    if (mustMissing.length) {
      kwNotes.push(`Missing: ${mustMissing.slice(0, 8).join(', ')}`);
      tips.push(`If you genuinely have them, add these JD keywords where you used them: ${mustMissing.slice(0, 6).join(', ')}.`);
    }
    // keyword stuffing: same skill repeated many times in the resume text
    const lower = text.toLowerCase();
    const stuffed = mustMatched.filter((k) => (lower.match(new RegExp(k.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) ?? []).length > 6);
    if (stuffed.length) {
      keywordScore -= 3;
      kwNotes.push(`Possible keyword stuffing: ${stuffed.join(', ')}`);
    }
  }
  breakdown.push({ key: 'keywords', label: 'Keyword match', score: clamp(keywordScore, 0, keywordMax), max: keywordMax, notes: kwNotes });

  // ---- 2. title alignment (10) ---------------------------------------------------------------------------------
  const titleNotes: string[] = [];
  let titleScore = 0;
  const wantedTitle = (targetTitle || '').trim();
  const haveTitles = [data.currentDesignation, ...(data.experiences ?? []).slice(0, 2).map((e) => e.designation)].filter(Boolean) as string[];
  if (wantedTitle) {
    const want = new Set(tokenize(wantedTitle));
    const best = Math.max(0, ...haveTitles.map((t) => {
      const have = new Set(tokenize(t));
      let hit = 0;
      for (const w of want) if (have.has(w)) hit++;
      return pct(hit, want.size || 1);
    }));
    titleScore = 10 * best;
    titleNotes.push(best >= 0.5 ? 'Your recent titles line up with the target role' : `Target title "${wantedTitle}" is not reflected in your recent titles`);
    if (best < 0.5) tips.push(`Mention the target role ("${wantedTitle}") in your summary headline if it is truthful for your experience.`);
  } else titleNotes.push('No target job selected');
  breakdown.push({ key: 'title', label: 'Title alignment', score: wantedTitle ? clamp(titleScore, 0, 10) : 0, max: wantedTitle ? 10 : 0, notes: titleNotes });

  // ---- 3. sections (15) ----------------------------------------------------------------------------------------
  const secNotes: string[] = [];
  const has = {
    contact: Boolean(data.email && data.phone),
    summary: Boolean(data.summary && data.summary.trim().length >= 40),
    experience: Boolean(data.experiences?.length),
    education: Boolean(data.educations?.length),
    skills: (data.skills?.length ?? 0) >= 6,
    projects: Boolean(data.projects?.length),
  };
  const secWeights: Record<keyof typeof has, number> = { contact: 3, summary: 2, experience: 4, education: 2, skills: 2, projects: 2 };
  let secScore = 0;
  for (const k of Object.keys(has) as Array<keyof typeof has>) {
    if (has[k]) secScore += secWeights[k];
    else secNotes.push(`Missing or thin: ${k}`);
  }
  if (!has.contact) tips.push('Add both an email and a phone number at the top.');
  if (!has.summary) tips.push('Add a 2-3 line summary naming your target role and strongest proof.');
  breakdown.push({ key: 'sections', label: 'Standard sections', score: secScore, max: 15, notes: secNotes });

  // ---- 4. format safety (10) -----------------------------------------------------------------------------------
  const fmtNotes: string[] = [];
  let fmt = 10;
  const missingDates = (data.experiences ?? []).filter((e) => !e.startDate).length;
  if (missingDates) {
    fmt -= Math.min(4, missingDates * 2);
    fmtNotes.push(`${missingDates} role(s) without start dates (ATS cannot compute tenure)`);
    tips.push('Give every role a start and end date (MMM YYYY).');
  }
  const words = text.split(/\s+/).filter(Boolean).length;
  if (words < 200) {
    fmt -= 3;
    fmtNotes.push('Very short resume text');
  } else if (words > 1100) {
    fmt -= 3;
    fmtNotes.push('Very long; aim for 1-2 pages');
    tips.push('Trim older or low-relevance bullets to keep the resume to 1-2 pages.');
  }
  if (/[│┃┆┇┊┋]|\t{2,}/.test(text)) {
    fmt -= 2;
    fmtNotes.push('Table-like characters found');
  }
  breakdown.push({ key: 'format', label: 'Parseable format', score: clamp(fmt, 0, 10), max: 10, notes: fmtNotes });

  // ---- 5. content strength (25) --------------------------------------------------------------------------------
  const bullets = [...(data.experiences ?? []), ...(data.projects ?? [])].flatMap((x) => bulletsOf(x.description));
  const cNotes: string[] = [];
  let content = 0;
  if (bullets.length) {
    const action = bullets.filter((b) => isAction((b.split(/\s+/)[0] || '').toLowerCase().replace(/[^a-z]/g, ''))).length;
    const metrics = bullets.filter((b) => METRIC.test(b)).length;
    const longBullets = bullets.filter((b) => b.split(/\s+/).length > 32).length;
    content += 10 * pct(action, bullets.length);
    content += 10 * Math.min(1, pct(metrics, bullets.length) / 0.4); // 40% of bullets with a result is full marks
    content += 5 * (1 - pct(longBullets, bullets.length));
    cNotes.push(`${action}/${bullets.length} bullets start with an action verb`, `${metrics}/${bullets.length} bullets include a measurable result`);
    if (pct(action, bullets.length) < 0.8) tips.push('Start each bullet with a strong verb (Built, Reduced, Led...).');
    if (pct(metrics, bullets.length) < 0.3) tips.push('Add real numbers where you have them (users, %, time saved, scale). Do not invent any.');
    if (longBullets) tips.push('Shorten bullets over ~30 words; keep each to 1-2 lines.');
  } else cNotes.push('No experience or project bullets found');
  const buzz = (text.match(BUZZ) ?? []).length;
  if (buzz) {
    content -= Math.min(5, buzz * 2);
    cNotes.push(`Buzzwords found (${buzz}); replace with evidence`);
  }
  breakdown.push({ key: 'content', label: 'Content strength', score: clamp(content, 0, 25), max: 25, notes: cNotes });

  const max = breakdown.reduce((a, b) => a + b.max, 0);
  const got = breakdown.reduce((a, b) => a + b.score, 0);
  const score = Math.round(clamp((got / (max || 1)) * 100));
  const coverageTotal = kw.mustHave.length + kw.niceToHave.length;
  return {
    score,
    breakdown,
    keywords: {
      mustHaveMatched: mustMatched,
      mustHaveMissing: mustMissing,
      niceMatched,
      niceMissing,
      coveragePct: coverageTotal ? Math.round((100 * (mustMatched.length + niceMatched.length)) / coverageTotal) : 0,
    },
    tips: [...new Set(tips)].slice(0, 6),
    hasJd,
  };
}
