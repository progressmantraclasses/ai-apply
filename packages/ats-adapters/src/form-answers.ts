/**
 * Answers application-form questions from saved data only: no model, no network. The API uses it before any AI
 * call and the page filler uses it directly, so known fields are filled at once. A fact we do not have comes back
 * as `missing`; it is never guessed.
 */
import type { CandidatePreferences, CandidateProfileDto, FormField } from '@applypilot/shared-types';
import { countInternships, inferSemanticKey, isAutofillFieldEnabled, isInternshipCountQuestion, isThirdPartyField, mapSemanticValue } from './base';
import { formatDateForControl, formatFullDate, isPresentDate, parseFlexibleDate, toIsoDate } from './dates';
import { canonicalCountry, countryInText, isYesNoOptions, parseNoticeDays, pickYesNo, splitPhone, validateOption } from './options';

export type QuestionType =
  | 'file'
  | 'consent'
  | 'eeo'
  | 'yes_no'
  | 'numeric'
  | 'logistics'
  | 'identity'
  | 'motivation'
  | 'behavioral'
  | 'strengths'
  | 'technical'
  | 'cover_letter'
  | 'open_ended';

export interface QuestionInput {
  label: string;
  /** HTML-ish field type: text, textarea, select, radio, checkbox, number, file... */
  fieldType?: string;
  options?: string[];
  maxLength?: number;
  placeholder?: string;
}

const LONG_TYPES: QuestionType[] = ['motivation', 'behavioral', 'strengths', 'technical', 'cover_letter', 'open_ended'];
export const isLongType = (t: QuestionType) => LONG_TYPES.includes(t);

const YES_NO_OPTION = /^\s*(yes|no|y|n|true|false)\b/i;

/** Agreements, declarations and marketing opt-ins: only the candidate can give these. */
const CONSENT =
  /\b(i (?:hereby )?(?:agree|consent|acknowledge|certify|confirm|accept|declare|authori[sz]e|understand|have read)|(?:do you|by [a-z]+ing.*you) (?:agree|consent|acknowledge|accept)|consent to|terms (?:of (?:use|service)|(?:and|&) conditions)|privacy (?:policy|notice)|data (?:processing|protection)|gdpr|declaration)\b|\b(?:subscribe|newsletter|job alerts?|talent (?:pool|community)|send me|keep me (?:posted|updated|informed)|receive (?:\w+ ){0,3}(?:updates|emails|messages))\b/;
/** Personal characteristics. Answered only from what the candidate saved for exactly this. */
const PROTECTED =
  /\b(gender|sex|race|racial|ethnic\w*|veteran|armed forces|disab\w*|pwd|differently abled|pronouns?|sexual orientation|hispanic|latino|lgbt\w*|transgender|caste|social category|reservation category|religion|marital status|nationality|citizenship|blood group)\b|\bcategory\b.*\b(obc|sc|st|ews)\b/;
/** Numbers and codes that identify the person; we do not store them. */
const PERSONAL_ID =
  /\b(aadhaa?r|uan|passport|driving licen[cs]e|(?:roll|registration|enrol?lment|application|account) (?:no|number|id)|employee (?:id|code|number)|ssn|social security|ifsc|voter|gstin?|referral code|reference (?:id|number|code)|coupon|otp|captcha|verification code|password)\b|^pan\b|\bpan (?:card|no|number)\b/;
const OPEN_START =
  /^(please )?(why|describe|explain|tell|share|elaborate|discuss|summari[sz]e|introduce|walk us|give (us )?an? (example|brief)|write (a|about|briefly)|briefly|in \d+ words|what (excites|motivates|interests|attracts|draws|makes|do you (know|like|love|hope|expect to)|are your (strengths|weaknesses|career|goals|biggest)|is your (biggest|greatest|proudest|approach|weakness|strength)|would you|have you|did you|was the)|how (do|did|would|will|have) you(?! hear| rate| know about))\b/;
const TENTH = /\b(10th|xth|tenth|ssc|sslc|matric\w*|(?:class|std\.?|standard)\s*(?:x|10))\b/;
const TWELFTH = /\b(12th|xiith|twelfth|hsc|puc|intermediate|(?:class|std\.?|standard)\s*(?:xii|12)|(?:senior|higher) secondary)\b/;
const SCHOOL_LEVEL = new RegExp(`${TENTH.source}|${TWELFTH.source}|\\b(high school|diploma)\\b`);

/** "What is your CGPA?" and "Please enter your CGPA*" both ask for "cgpa". */
export function plainLabel(label: string): string {
  return (label || '')
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/[*:]+\s*$|\(required\)|\brequired\s*$/g, '')
    .trim()
    .replace(/^(please |kindly )?(what(?:'s| is| are)|enter|provide|mention|specify|select|choose|add|fill in|type)\s+(in )?(your |the |an? )?/, '')
    .replace(/^your\s+/, '')
    .replace(/\?+$/, '')
    .trim();
}

const longSubtype = (label: string): QuestionType => {
  if (
    /^(please )?why\b|\bwhy\b.*\b(us|this (company|role|position|job|team)|want to (join|work)|interested|apply|our)\b|what (attracts|excites|interests|draws|motivates|makes) you|why are you (a good )?fit/.test(label)
  )
    return 'motivation';
  if (/\b(tell (us|me) about a time|describe (?:a |an |your )?(time|situation|project|challenge)|give (us )?an example|biggest challenge|conflict|failure|mistake you|situation where|proudest)\b/.test(label)) return 'behavioral';
  if (/\b(strengths?|weakness(es)?|greatest|areas? (of|for) improvement)\b/.test(label)) return 'strengths';
  if (/\b(experience (with|in)|proficien|familiar|tell us about your (experience|background|skills)|technical skills|tech stack)\b/.test(label)) return 'technical';
  return 'open_ended';
};

export function classifyQuestion(q: QuestionInput): QuestionType {
  const label = (q.label || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const type = (q.fieldType || '').toLowerCase();
  const opts = q.options ?? [];
  const freeText = opts.length === 0 && !['number', 'date', 'month', 'checkbox', 'radio', 'select', 'email', 'tel', 'url'].includes(type);

  if (type === 'file') return 'file';
  if (/\b(cover letter|covering letter|cover note|letter of (interest|motivation)|motivation letter)\b/.test(label)) return 'cover_letter';
  if (CONSENT.test(label) && type !== 'textarea') return 'consent';
  if (PROTECTED.test(label) && type !== 'textarea') return 'eeo';
  if (freeText && (OPEN_START.test(label) || /\b(about yourself|in your own words)\b/.test(label))) return longSubtype(label);
  if (isYesNoOptions(opts) || (opts.length >= 2 && opts.length <= 4 && opts.some((o) => YES_NO_OPTION.test(o)))) return 'yes_no';
  if (/\b(salary|ctc|compensation|pay expectation|package|stipend|notice period|start date|earliest|when can you (start|join)|how soon can you|availability|available to start|last working day|joining date)\b/.test(label)) return 'logistics';
  if (/\b(any|have|with)\b.*\b(active\s+)?(backlogs?|arrears?)\b/.test(label) && type !== 'number' && type !== 'textarea') return 'yes_no';
  if (/\b(currently studying|currently enrolled|currently employed|currently working|night shift|rotational shift|work in shifts)\b/.test(label) && type !== 'textarea') return 'yes_no';
  if (
    /\bhow many years\b|\b(years|yrs) of (?:[\w.+#]+ ){0,3}experience\b|\bexperience\b.*\b(years|yrs|months)\b|^number of /.test(label) ||
    type === 'number' ||
    (/\b(c?gpa|cumulative gpa|10th|ssc|matric|class\s*x\b|12th|hsc|intermediate|class\s*xii\b|active\s+backlogs?|arrears?|graduation year|passing year|year of passing)\b/.test(label) &&
      type !== 'textarea' &&
      !/\b(degree|college|university|institution|branch|stream|specialization|board|school name)\b/.test(label))
  ) {
    return 'numeric';
  }
  if (/^(are|do|will|have|can|would|is|did|were) (you|your)\b/.test(label) && opts.length === 0 && type !== 'textarea') return 'yes_no';
  if (/\b(first name|last name|full name|your name|email|phone|mobile|linkedin|github|portfolio|website|city|address|pincode|zip|postal|country|location|date of birth|dob|birth date)\b/.test(label) && type !== 'textarea')
    return 'identity';
  if (freeText || type === 'textarea') {
    const sub = longSubtype(label);
    if (sub !== 'open_ended') return sub;
    if (type === 'textarea' || (q.maxLength ?? 0) > 200) return 'open_ended';
    // A real sentence typed without a field type (the "ask AI" box) is a question, not a contact field.
    if (!type && /\?\s*$/.test(label) && label.split(' ').length >= 5) return 'open_ended';
  }
  return 'identity';
}

const pick = (options: string[] | undefined, ...preferred: RegExp[]): string | null => {
  for (const re of preferred) {
    const hit = options?.find((o) => re.test(o));
    if (hit) return hit;
  }
  return null;
};

const DECLINE = /prefer not|decline|do(?:es)? not (?:wish|want)|don'?t (?:wish|want)|not to (say|answer|disclose|specify)|rather not|choose not|undisclosed|not specified/i;

export interface StructuredAnswer {
  answer: string | null;
  source: 'structured' | 'missing';
  missing?: string;
  /** MEDIUM when the value was worked out from dates or work history instead of being saved as such. */
  confidence?: 'HIGH' | 'MEDIUM';
}

const formatCleanNumber = (n: number): string => String(Math.round(n * 100) / 100).replace(/\.00?$/, '');

function parseCgpaFromEducationGrade(grade?: string | null): number | null {
  if (!grade) return null;
  const g = grade.trim();
  if (!g || /%|\/\s*4(?:\.0)?\b/.test(g)) return null;
  const m = g.match(/(\d+(?:\.\d{1,2})?)\s*(?:\/\s*10(?:\.0)?|cgpa|gpa)?/i);
  if (!m) return null;
  const v = Number(m[1]);
  if (!Number.isFinite(v) || v <= 0 || v > 10) return null;
  return /cgpa|gpa|\/\s*10/i.test(g) || v <= 10 ? v : null;
}

function parseYearFromDate(d?: string | null): number | null {
  if (!d) return null;
  const m = d.match(/\b(19\d{2}|20\d{2})\b/);
  return m ? Number(m[1]) : null;
}

function parseSalaryRange(raw?: string | null): { min: number; max: number; unit: 'LPA' | 'INR' | 'UNKNOWN' } | null {
  if (!raw) return null;
  const s = raw.replace(/,/g, '').trim();
  const isLpa = /\b(lpa|lakhs?|lacs?)\b/i.test(s);
  const isInr = /\b(inr|rs\.?|rupees)\b|₹/i.test(s);
  const nums = [...s.matchAll(/(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1])).filter((n) => Number.isFinite(n) && n > 0);
  if (!nums.length) return null;
  const min = nums[0];
  const max = nums.length >= 2 ? nums[1] : nums[0];
  if (isLpa) return { min, max, unit: 'LPA' };
  if (isInr || min >= 100000) return { min, max, unit: 'INR' };
  return { min, max, unit: 'UNKNOWN' };
}

const currencyIn = (label: string): string | undefined => {
  if (/\b(usd|us dollars?|dollars?)\b|\$/i.test(label)) return 'USD';
  if (/\b(eur|euros?)\b|€/i.test(label)) return 'EUR';
  if (/\b(gbp|pounds?)\b|£/i.test(label)) return 'GBP';
  if (/\b(aed|sgd|cad|aud)\b/i.test(label)) return label.match(/\b(aed|sgd|cad|aud)\b/i)![1].toUpperCase();
  if (/\b(inr|rupees|rs\.?|lpa|lakhs?|lacs?)\b|₹/i.test(label)) return 'INR';
  return undefined;
};

/** Expected salary in the unit the question asks for (LPA, rupees, a band), or null when it cannot be stated truthfully. */
function formatSalaryForQuestion(
  q: QuestionInput,
  sc: NonNullable<CandidatePreferences['screening']>,
  expectedSalary?: string | null,
): string | null {
  const label = (q.label || '').toLowerCase();
  const wantsLpa = /\b(lpa|lakhs?|lacs?)\b/i.test(label);
  const wantsInr = !wantsLpa && /\b(inr|rupees|rs\.?)\b|₹/i.test(label);
  const isNumberField = (q.fieldType || '').toLowerCase() === 'number';
  const opts = q.options ?? [];

  const hasRange = sc.salaryMin != null || sc.salaryMax != null;
  const parsed = hasRange ? null : parseSalaryRange(expectedSalary);
  const lo = hasRange ? (sc.salaryMin ?? sc.salaryMax)! : (parsed?.min ?? null);
  const hi = hasRange ? (sc.salaryMax ?? sc.salaryMin)! : (parsed?.max ?? null);
  const cur = (hasRange ? sc.salaryCurrency || '' : '').toUpperCase();
  const isInr = hasRange ? cur === 'INR' || (!cur && lo! >= 100000) : parsed?.unit === 'LPA' || parsed?.unit === 'INR';
  // Never answer in a currency the candidate did not state the amount in.
  const asked = currencyIn(label);
  if (asked && asked !== (cur || (isInr ? 'INR' : currencyIn(expectedSalary || '') ?? asked))) return null;

  if (lo == null || hi == null) return expectedSalary ? validateOption(expectedSalary, opts) : null;
  const scale = parsed?.unit === 'LPA' ? 100000 : 1;
  if (opts.length) {
    const direct = expectedSalary ? validateOption(expectedSalary, opts) : null;
    if (direct || !isInr) return direct ?? validateOption(formatCleanNumber(lo), opts);
    const biggest = Math.max(...opts.flatMap((o) => [...o.replace(/,/g, '').matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]))), 0);
    return validateOption(formatCleanNumber(biggest >= 10000 ? lo * scale : (lo * scale) / 100000), opts);
  }
  const span = (a: number, b: number, suffix = '') => `${a !== b ? `${formatCleanNumber(a)}-${formatCleanNumber(b)}` : formatCleanNumber(a)}${suffix}`;
  if (isInr && wantsLpa) {
    const a = (lo * scale) / 100000;
    return isNumberField ? formatCleanNumber(a) : span(a, (hi * scale) / 100000, ' LPA');
  }
  if (isInr && wantsInr) {
    if (isNumberField || !hasRange) return isNumberField ? String(Math.round(lo * scale)) : span(Math.round(lo * scale), Math.round(hi * scale));
  }
  if (isNumberField) return hasRange ? String(Math.round(lo)) : formatCleanNumber(lo);
  if (!hasRange) return expectedSalary ?? null;
  const prefix = sc.salaryCurrency ? `${sc.salaryCurrency} ` : '';
  return sc.salaryMin != null && sc.salaryMax != null ? `${prefix}${sc.salaryMin}-${sc.salaryMax}` : `${prefix}${lo}`;
}

// ---- experience worked out from the saved work history ------------------------------------------------------------

type WorkHistory = Pick<CandidateProfileDto, 'experienceYears'> & Partial<Pick<CandidateProfileDto, 'experiences' | 'skills' | 'projects'>>;

const GENERIC_EXPERIENCE =
  /\b(total|overall|relevant|work(ing)?|professional|industry|full[- ]?time|part[- ]?time|job|corporate|it|do|you|have|your|years?|yrs?|months?|of|in|the|a|an|and|hands[- ]?on|prior|previous|post[- ]qualification|this|similar|role|field|domain|how|many|much|experience|exp|with|using|as|on|at least|minimum|more than|over|or|\d+)\b/g;

const skillText = (s: string): string => ` ${s.toLowerCase().replace(/\.js\b/g, 'js').replace(/[^a-z0-9+#]+/g, ' ').trim()} `;
const mentions = (hay: string, needle: string): boolean => {
  const n = skillText(needle);
  return n.trim().length > 0 && skillText(hay).includes(n);
};

/** What an experience question is about: "How many years of React experience do you have?" -> "react". Empty = all work. */
export function experienceSubject(label: string): string {
  return (label || '')
    .toLowerCase()
    .replace(/\(.*?\)|[?*:,]/g, ' ')
    .replace(GENERIC_EXPERIENCE, ' ')
    .replace(/(^|\s)\+(?=\s|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Years covered by the matching entries, overlapping jobs counted once. Null when the dates do not say. */
function yearsFromHistory(profile: WorkHistory, subject: string): number | null {
  const now = new Date();
  const nowIdx = now.getFullYear() * 12 + now.getMonth();
  const spans: Array<[number, number]> = [];
  for (const e of profile.experiences ?? []) {
    if (!mentions(`${e.designation} ${e.description ?? ''}`, subject)) continue;
    const start = parseFlexibleDate(e.startDate);
    const end = parseFlexibleDate(e.endDate);
    const current = e.isCurrent || end?.present;
    if (!start?.year || !start.month || (!current && (!end?.year || !end.month))) return null;
    spans.push([start.year * 12 + start.month - 1, current ? nowIdx : end!.year! * 12 + end!.month! - 1]);
  }
  if (!spans.length) return null;
  spans.sort((a, b) => a[0] - b[0]);
  let months = 0;
  let until = -Infinity;
  for (const [a, b] of spans) {
    months += Math.max(0, b - Math.max(a, until));
    until = Math.max(until, b);
  }
  const years = Math.round((months / 12) * 10) / 10;
  return profile.experienceYears != null && profile.experienceYears > 0 ? Math.min(years, profile.experienceYears) : years;
}

function skillYears(profile: WorkHistory, subject: string): { years: number; confidence: 'HIGH' | 'MEDIUM' } | null {
  const saved = profile.skills?.find((s) => mentions(subject, s.name) || mentions(s.name, subject));
  if (saved?.yearsOfExperience != null) return { years: saved.yearsOfExperience, confidence: 'HIGH' };
  // Nobody can have worked longer with a tool than they have worked at all.
  if (profile.experienceYears === 0) return { years: 0, confidence: 'HIGH' };
  const years = yearsFromHistory(profile, saved?.name ?? subject);
  return years == null ? null : { years, confidence: 'MEDIUM' };
}

const hasSkill = (profile: WorkHistory, skill: string): boolean =>
  Boolean(
    profile.skills?.some((s) => mentions(s.name, skill) || mentions(skill, s.name)) ||
      profile.experiences?.some((e) => mentions(`${e.designation} ${e.description ?? ''}`, skill)) ||
      profile.projects?.some((p) => mentions(`${p.title} ${p.description ?? ''} ${(p.technologies ?? []).join(' ')}`, skill)),
  );

const SKILL_QUESTION = /\b(?:experience|expertise|proficien\w+|familiar\w*|knowledge|worked|skilled|comfortable|hands[- ]on)\s+(?:with|in|on|of|using)\s+(.+)$|\b(?:do you (?:know|use)|have you (?:used|built with))\s+(.+)$/;

/** "Do you have experience with X and Y?": Yes only when the saved data shows every one. Never a "No". */
function knowsAsked(profile: WorkHistory, label: string): boolean {
  const m = label.replace(/\(.*?\)|[?*:.](?=\s|$)/g, ' ').match(SKILL_QUESTION);
  const phrase = (m?.[1] ?? m?.[2] ?? '').trim();
  if (!phrase) return false;
  const any = /\bor\b/.test(phrase);
  const parts = phrase
    .split(/,|\/|&|\band\b|\bor\b/)
    .map((p) => p.replace(/\b(the|a|an|programming|language|framework|database|development)\b/g, ' ').trim())
    .filter(Boolean);
  return parts.length > 0 && (any ? parts.some((p) => hasSkill(profile, p)) : parts.every((p) => hasSkill(profile, p)));
}

const DEGREE_RANK: Array<[RegExp, number]> = [
  [/ph\.?\s?d|doctor/i, 3],
  [/^m\.?\s?(tech|e|sc|com|a|s|arch|des)\b|m\.?b\.?a|m\.?c\.?a|master|post\s?-?graduat/i, 2],
  [/^b\.?\s?(tech|e|sc|com|a|s|arch|des)\b|b\.?b\.?a|b\.?c\.?a|bachelor|graduat/i, 1],
];
const degreeRank = (s: string): number => DEGREE_RANK.find(([re]) => re.test(s.trim()))?.[1] ?? 0;

type StructuredProfile = Pick<CandidateProfileDto, 'expectedSalary' | 'noticePeriod' | 'experienceYears' | 'preferences'> &
  Partial<Pick<CandidateProfileDto, 'educations' | 'experiences' | 'skills' | 'projects' | 'location' | 'portfolioUrl'>>;

/** Whether the course has ended: true / false, or null when the saved dates do not say. */
function studiesFinished(profile: StructuredProfile): boolean | null {
  const end = parseFlexibleDate(profile.educations?.[0]?.endDate);
  if (end?.present) return false;
  const year = profile.preferences?.academics?.batchYear ?? end?.year;
  if (year == null) return null;
  const now = new Date();
  if (year !== now.getFullYear()) return year < now.getFullYear();
  if (!end?.month || end.year !== year) return null;
  return end.month < now.getMonth() + 1;
}

/**
 * Answers screening, logistics and academic questions from structured profile data. `null` = not a question this
 * function knows. Never guesses: missing data -> `missing`.
 */
export function resolveStructured(type: QuestionType, q: QuestionInput, profile: StructuredProfile): StructuredAnswer | null {
  const label = (q.label || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const fieldType = (q.fieldType || '').toLowerCase();
  const prefs: CandidatePreferences = profile.preferences ?? {};
  const sc = prefs.screening ?? {};
  const academics = prefs.academics ?? {};
  const edu = profile.educations?.[0];
  const opts = q.options ?? [];
  const yesNoOpts = isYesNoOptions(opts);
  const isNumber = fieldType === 'number';
  const missing = (what: string): StructuredAnswer => ({ answer: null, source: 'missing', missing: what });
  const found = (answer: string, confidence: 'HIGH' | 'MEDIUM' = 'HIGH'): StructuredAnswer => ({ answer, source: 'structured', confidence });
  const finishOption = (raw: string, missingLabel: string, confidence: 'HIGH' | 'MEDIUM' = 'HIGH'): StructuredAnswer => {
    const matched = validateOption(raw, opts);
    return matched ? found(matched, confidence) : missing(missingLabel);
  };
  const yn = (val: 'yes' | 'no' | undefined, what: string): StructuredAnswer => {
    if (!val) return missing(what);
    if (!opts.length) return found(val === 'yes' ? 'Yes' : 'No');
    const o = pickYesNo(opts, val === 'yes');
    return o ? found(o) : missing(what);
  };

  if (type === 'consent') return missing('needs your own agreement');

  if (type === 'eeo') {
    const eeo = prefs.eeo ?? {};
    if (sc.eeoDefault === 'answer') {
      let saved: string | undefined;
      if (/\b(hispanic|latino)\b/.test(label)) saved = eeo.hispanic === 'yes' ? 'Yes' : eeo.hispanic === 'no' ? 'No' : undefined;
      else if (/\bveteran\b/.test(label)) saved = eeo.veteranStatus;
      else if (/\barmed forces\b/.test(label)) saved = eeo.armedForces;
      else if (/\bdisab|\bpwd\b|differently abled/.test(label)) saved = eeo.disability;
      else if (/\b(lgbt\w*|sexual orientation|transgender)\b/.test(label)) saved = eeo.lgbt;
      else if (/\b(race|racial|ethnic\w*)\b/.test(label)) saved = eeo.ethnicity;
      else if (/\b(gender|sex)\b/.test(label)) saved = eeo.gender;
      saved = saved?.trim();
      const chosen = saved && !/prefer not|decline/i.test(saved) ? validateOption(saved, opts) : null;
      if (chosen) return found(chosen);
    }
    // Default is to decline; never infer someone's demographics.
    const decline = pick(opts, DECLINE);
    return decline ? found(decline) : missing('EEO question: answer it yourself');
  }

  // ---- age and birthday: only from the saved birthday ----
  const birthday = prefs.personal?.birthday?.trim();
  const wantsAge = /^(your |current )?age\b|\b(at least|over|above|older than|completed)\s+(18|21)\b|\b(18|21)\s*(\+|years?|yrs?)\b.*\b(age|old|older|above)\b/.test(label);
  if (wantsAge) {
    const b = birthday?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!b) return missing('date of birth');
    const now = new Date();
    const age = now.getFullYear() - Number(b[1]) - (now.getMonth() + 1 < Number(b[2]) || (now.getMonth() + 1 === Number(b[2]) && now.getDate() < Number(b[3])) ? 1 : 0);
    const floor = label.match(/\b(18|21)\b/);
    return floor ? yn(age >= Number(floor[1]) ? 'yes' : 'no', 'age') : finishOption(String(age), 'age');
  }
  if (/\b(date of birth|dob|birth date|birthday)\b/.test(label)) {
    return birthday ? found(formatFullDate(birthday, { type: fieldType, placeholder: q.placeholder }) ?? birthday) : missing('date of birth');
  }
  if (/\b(night shifts?|rotational shifts?|work in shifts|shift preference|shift timings?)\b/.test(label)) return missing('shift preference');
  if (/\bpreferred\b.*\b(location|city|cities)\b/.test(label) && !yesNoOpts) {
    const wanted = (prefs.preferredJobLocations ?? []).filter(Boolean);
    if (!wanted.length) return missing('preferred job location');
    if (!opts.length) return found(wanted.join(', '));
    const hit = wanted.map((w) => validateOption(w, opts)).find(Boolean);
    return hit ? found(hit) : missing('preferred job location');
  }

  // ---- how the candidate can work: authorization, sponsorship, relocation, work mode ----
  if (type === 'yes_no' || type === 'identity') {
    const authorized = /(authori[sz]ed|legally (eligible|allowed|permitted|entitled)|right to work|eligible to work|(work|employment) authori[sz]ation|work permit)/.test(label);
    const withoutSponsor = /\b(without|no)\b[^?]*\bsponsor/.test(label);
    if (authorized || withoutSponsor) {
      const named = countryInText(q.label || '');
      const address = prefs.address?.country || (profile.location?.includes(',') ? profile.location.split(',').pop() : undefined);
      const home = canonicalCountry(address);
      // A saved "yes" is about the candidate's own country; it says nothing about another one.
      const own =
        named === 'united states' ? (sc.authorizedToWorkUS ?? (home === named ? sc.authorizedToWork : undefined))
        : named === 'canada' ? (sc.authorizedToWorkCanada ?? (home === named ? sc.authorizedToWork : undefined))
        : named && home && named !== home ? undefined
        : sc.authorizedToWork;
      const what = named ? `work authorization (${named})` : 'work authorization';
      if (!withoutSponsor) return yn(own, what);
      if (own === 'no' || sc.requiresSponsorship === 'yes') return yn('no', what);
      return yn(own === 'yes' && sc.requiresSponsorship === 'no' ? 'yes' : undefined, `${what} and sponsorship`);
    }
    if (/sponsor/.test(label)) return yn(sc.requiresSponsorship, 'visa sponsorship requirement');
    if (/relocat/.test(label)) return yn(sc.willingToRelocate, 'willingness to relocate');
    const mode = sc.remotePreference;
    if (/\b(work ?(mode|place type|arrangement|model|setup)|mode of work|work type)\b/.test(label) && opts.length && !yesNoOpts) {
      const hit =
        mode === 'remote' ? pick(opts, /remote|work from home|wfh/i)
        : mode === 'hybrid' ? pick(opts, /hybrid/i)
        : mode === 'onsite' ? pick(opts, /on-?\s?site|office/i)
        : mode === 'flexible' ? pick(opts, /flexible|any|open to all|no preference/i)
        : null;
      return hit ? found(hit) : missing('work mode preference');
    }
    if (/\b(remote(ly)?|hybrid|on-?site|in[- ]office|work from (the )?(office|home))\b/.test(label)) {
      if (!mode) return missing('work mode preference');
      const wantsHybrid = /hybrid/.test(label);
      const wantsOffice = /(on-?site|in[- ]office|work from (the )?office)/.test(label);
      const everyDay = /\b(5|five|6|six|all) (working )?days\b|full[- ]?time (on-?site|in[- ]office)/.test(label);
      if (mode === 'flexible') return yn('yes', 'work mode preference');
      if (wantsHybrid) return yn(mode === 'hybrid' ? 'yes' : mode === 'remote' ? 'no' : undefined, 'work mode preference');
      if (wantsOffice) return yn(mode === 'onsite' ? 'yes' : mode === 'remote' ? 'no' : everyDay ? undefined : 'yes', 'work mode preference');
      return yn(mode === 'remote' || mode === 'hybrid' ? 'yes' : 'no', 'work mode preference');
    }
    if (/\b(currently studying|currently enrolled|currently pursuing|(are you|currently) a student)\b/.test(label)) {
      const finished = studiesFinished(profile);
      return yn(finished == null ? undefined : finished ? 'no' : 'yes', 'currently studying status');
    }
    if (/\b(currently employed|currently working)\b/.test(label)) {
      if (!profile.experiences?.length) return missing('current employment status');
      return yn(profile.experiences.some((e) => e.isCurrent || isPresentDate(e.endDate)) ? 'yes' : 'no', 'current employment status');
    }
    if (/\breferred\b|\breferral\b/.test(label) && (yesNoOpts || type === 'yes_no')) return yn(prefs.other?.referredBy?.trim() ? 'yes' : undefined, 'employee referral');
  }

  // ---- joining date and notice ----
  const noticeDays = parseNoticeDays(profile.noticePeriod || '');
  if (/\bimmediate(ly)?\b.*\bjoin|\bjoin\w*\b.*\bimmediate|\b(start|available)\b.*\bimmediately\b/.test(label) && (yesNoOpts || type === 'yes_no')) {
    return yn(noticeDays == null ? undefined : noticeDays === 0 ? 'yes' : 'no', 'notice period');
  }
  const within = label.match(/\b(?:join|start|onboard)\w*\b.*\b(?:within|in)\s+(\d+\s*(?:days?|weeks?|months?))/);
  if (within && (yesNoOpts || type === 'yes_no')) return yn(noticeDays == null ? undefined : noticeDays <= parseNoticeDays(within[1])! ? 'yes' : 'no', 'notice period');
  if (/\bserving\b.*\bnotice\b|\blast working day\b|\bnotice period\b.*\b(negotiable|buy ?out)\b|\bbuy ?out\b/.test(label)) return missing('details of your current notice');

  // ---- India academic fields (profile.preferences.academics with safe fallback to educations[0]) ----
  if (/\b(backlogs?|arrears?)\b/.test(label)) {
    if (academics.activeBacklogs == null) return missing('active backlogs');
    if (/\b(history|ever|cleared|closed|previous|past)\b/.test(label) && academics.activeBacklogs === 0) return missing('backlog history');
    if (type === 'yes_no') return yn(academics.activeBacklogs > 0 ? 'yes' : 'no', 'active backlogs');
    if (opts.length && academics.activeBacklogs === 0) {
      const noneOpt = pick(opts, /^\s*(0|none|nil|no(\s+active)?\s*(backlogs?|arrears?)?|zero)\s*$/i, /^\s*no\b/i);
      if (noneOpt) return found(noneOpt);
    }
    return finishOption(String(academics.activeBacklogs), 'active backlogs');
  }
  const asksMarks = /percent|%|marks|score|grade|result|aggregate/.test(label);
  const shortLabel = label.split(' ').length <= 3;
  const notMarks = /\b(board|school|year|passing|passed|stream|subjects?|name)\b/.test(label);
  for (const [re, value, what] of [
    [TENTH, academics.tenthPercent, '10th percentage'],
    [TWELFTH, academics.twelfthPercent, '12th percentage'],
  ] as const) {
    if (!re.test(label) || /\b(highest|degree|level of education)\b/.test(label)) continue;
    if (!notMarks && !/\bc?gpa\b/.test(label) && (asksMarks || shortLabel)) return value != null ? finishOption(formatCleanNumber(value), what) : missing(what);
    return missing(re === TENTH ? '10th details' : '12th details');
  }
  if (/\b(c?gpa|cumulative gpa)\b/.test(label) && !/\bsgpa\b/.test(label)) {
    const cgpa = /out of (4|5)\b|\/\s*[45]\b/.test(label) ? null : (academics.cgpa ?? parseCgpaFromEducationGrade(edu?.grade));
    return cgpa != null ? finishOption(formatCleanNumber(cgpa), 'CGPA') : missing('CGPA');
  }
  if (asksMarks && /\b(graduation|degree|ug|college|university|b\.?\s?tech|engineering|aggregate|academic)\b/.test(label)) {
    const pct = edu?.grade?.match(/(\d{2}(?:\.\d+)?)\s*%/);
    return pct ? finishOption(pct[1], 'graduation percentage') : missing('graduation percentage');
  }
  if (/\b(graduation year|year of graduation|graduating year|passing year|year of passing|pass(ed)?[- ]?out year|batch year|batch)\b/.test(label) && fieldType !== 'date' && !yesNoOpts) {
    const yr = academics.batchYear ?? parseYearFromDate(edu?.endDate);
    return yr != null ? finishOption(String(yr), 'graduation year') : missing('graduation year');
  }
  if (yesNoOpts && /\b(have|hold|completed|possess)\b.*\b(degree|bachelor'?s?|master'?s?|graduat\w*|ph\.?d|b\.?tech|mba)\b/.test(label)) {
    const wanted = degreeRank(label.match(/(ph\.?\s?d|doctor\w*|m\.?tech|mba|mca|master\w*|post[- ]?graduat\w*|b\.?tech|bachelor\w*|graduat\w*)/)?.[1] ?? 'bachelor');
    const subject = label.match(/\bin ([a-z][a-z &/]+)/)?.[1];
    const fits = !subject || /\bany\b/.test(subject) || Boolean(edu?.fieldOfStudy && subject.includes(edu.fieldOfStudy.toLowerCase()));
    const has = Boolean(edu && fits && degreeRank(edu.degree) >= wanted && studiesFinished(profile));
    return yn(has ? 'yes' : undefined, 'completed degree');
  }
  const aboutSchoolRecord = /\b(roll|registration|enrol?lment|id|code|number|city|location|address|state|country|email|tier|website|phone|tpo|university exam)\b/;
  if ((type === 'identity' || type === 'numeric') && !yesNoOpts) {
    if (
      /\b(degree|qualification|(level of|highest) education|education level)\b/.test(label) &&
      !/\b(college|university|institution|branch|stream|year|date|month|cgpa|gpa|%)\b/.test(label)
    ) {
      const deg = academics.degree?.trim() || edu?.degree?.trim();
      if (deg) return finishOption(deg, 'degree');
    }
    if (/\b(branch|stream|speciali[sz]ation|field of study|discipline|major)\b/.test(label)) {
      const branch = academics.branch?.trim() || edu?.fieldOfStudy?.trim();
      const matched = branch ? validateOption(branch, opts) : null;
      if (matched) return found(matched);
      // A named field that is not in the list: the closest option is a judgement, so leave it to the caller.
      return branch ? null : missing('branch / field of study');
    }
    if (/\b(college|university|institution|institute)\b/.test(label) && !/\b(degree|branch|stream|batch|year|cgpa|gpa|%)\b/.test(label)) {
      if (aboutSchoolRecord.test(label)) return missing(q.label);
      const inst = edu?.institution?.trim();
      if (inst) return finishOption(inst, 'college / university');
    }
  }

  // ---- notice period, start date, pay ----
  if (type === 'logistics' || /\b(notice period|ctc|salary)\b/.test(label)) {
    if (/notice/.test(label)) {
      if (!profile.noticePeriod) return missing('notice period');
      if (!opts.length && noticeDays != null && (isNumber || /\bin (days|weeks|months)\b|\((days|weeks|months)\)/.test(label))) {
        return found(formatCleanNumber(/month/.test(label) ? noticeDays / 30 : /week/.test(label) ? noticeDays / 7 : noticeDays));
      }
      if (isNumber) return missing('notice period');
      return finishOption(profile.noticePeriod, 'notice period');
    }
    if (/(start date|joining date|earliest|when can you (start|join)|how soon can you|available to start|availability|available from)/.test(label) && !yesNoOpts) {
      const control = { type: fieldType, placeholder: q.placeholder };
      const wantsDate = fieldType === 'date' || /[dmy]{2,4}[/.-][dmy]{2,4}/i.test(q.placeholder || '');
      if (wantsDate) {
        const saved = sc.earliestStartDate ? formatFullDate(sc.earliestStartDate, control) : undefined;
        if (saved) return found(saved);
        const days = parseNoticeDays(sc.earliestStartDate || '') ?? noticeDays;
        if (days == null) return missing('earliest start date');
        const start = new Date();
        start.setDate(start.getDate() + days);
        return found(formatFullDate(toIsoDate(start), control)!, 'MEDIUM');
      }
      if (sc.earliestStartDate) return finishOption(sc.earliestStartDate, 'earliest start date');
      if (!profile.noticePeriod) return missing('earliest start date');
      if (opts.length) return finishOption(profile.noticePeriod, 'earliest start date');
      return found(noticeDays === 0 ? 'Immediately' : `After my notice period (${profile.noticePeriod})`);
    }
    if (/(salary|ctc|compensation|pay\b|package|stipend)/.test(label)) {
      if (yesNoOpts) return missing('salary question');
      if (/\b(current|present|existing|previous|last|fixed|variable)\b/.test(label) && !/\bexpect\w*\b/.test(label)) return missing('current salary / CTC');
      if (/\b(stipend|monthly|per month|hourly|per hour|daily|weekly)\b/.test(label)) return missing('pay for this period');
      const formatted = formatSalaryForQuestion(q, sc, profile.expectedSalary);
      return formatted ? found(formatted) : missing('expected salary');
    }
  }

  // ---- experience ----
  if (/\bfresher\b/.test(label) || (opts.length === 2 && opts.some((o) => /^fresher$/i.test(o.trim())))) {
    if (profile.experienceYears == null) return missing('years of experience');
    const isFresher = profile.experienceYears === 0;
    if (yesNoOpts || !opts.length) return yn(isFresher ? 'yes' : 'no', 'years of experience');
    const hit = isFresher ? pick(opts, /fresher/i) : pick(opts, /^experienced/i);
    return hit ? found(hit) : finishOption(String(profile.experienceYears), 'years of experience');
  }
  const aboutInternships = isInternshipCountQuestion(label) || /\binternships?\b/.test(label);
  if (aboutInternships && (yesNoOpts || type === 'yes_no') && /\b(completed|done|have|any|prior|previous)\b/.test(label)) {
    return yn(countInternships(profile as CandidateProfileDto) > 0 ? 'yes' : undefined, 'internships');
  }
  const asksAmount =
    /\b(experience|exp)\b/.test(label) &&
    (type === 'numeric' || (/\b(total|overall|relevant|years?|yrs?|months?)\b/.test(label) && !yesNoOpts && !['textarea'].includes(fieldType)));
  if (asksAmount && !aboutInternships) {
    const subject = experienceSubject(label);
    const relevant = /\brelevant\b/.test(label);
    const total = profile.experienceYears;
    const amount = subject
      ? skillYears(profile, subject)
      : relevant && total !== 0
        ? null
        : total != null
          ? { years: total, confidence: 'HIGH' as const }
          : null;
    if (!amount) return missing(subject ? `years of experience with ${subject}` : relevant ? 'years of relevant experience' : 'years of experience');
    const inMonths = /\bmonths?\b/.test(label) && !/\b(years?|yrs?)\b/.test(label);
    return finishOption(formatCleanNumber(inMonths ? Math.round(amount.years * 12) : amount.years), 'years of experience', amount.confidence);
  }
  if (type === 'yes_no' && !aboutInternships) {
    const atLeast = label.match(/\b(\d+(?:\.\d+)?)\s*\+?\s*(?:or more )?(?:years?|yrs?)\b/);
    if (atLeast && /\b(experience|exp)\b/.test(label)) {
      const need = Number(atLeast[1]);
      const subject = experienceSubject(label);
      if (!subject) return yn(profile.experienceYears == null ? undefined : profile.experienceYears >= need ? 'yes' : 'no', 'years of experience');
      const amount = skillYears(profile, subject);
      if (amount && amount.years >= need) return yn('yes', 'years of experience');
      return yn(amount?.confidence === 'HIGH' ? 'no' : undefined, `years of experience with ${subject}`);
    }
    if (SKILL_QUESTION.test(label)) return knowsAsked(profile, label) ? yn('yes', label) : null;
  }
  return null;
}

// ---- one field, end to end ------------------------------------------------------------------------------------------

export interface FieldResolution {
  type: QuestionType;
  /** Ready to put in the field (for dropdowns: exactly one of the options). */
  answer?: string;
  confidence?: 'HIGH' | 'MEDIUM';
  /** Why it is empty: a fact we do not have, or something only the candidate may answer. */
  missing?: string;
  /** Not answerable from saved data alone, but a model may answer it from the candidate's facts. */
  needsAi?: boolean;
  /** Value we know when none of the options says exactly that; the model only has to pick the closest option. */
  known?: string;
}

export interface ResolveOptions {
  name?: string;
  /** Page-side key; used for "work history" / "education" rows, where the label alone is ambiguous. */
  semanticKey?: string;
  /** Which repeated row (1st job, 2nd school...) the field is in. */
  blockIndex?: number;
  /** The form has a separate country-code field, so the phone field takes the local number. */
  splitPhone?: boolean;
}

const ROW_KEY = /^(experience(?!Years)|education)/;
const DATE_KEY = /^(graduationDate|(?:experience|education)(?:Start|End)Date)$/;
/** Links people keep under "other websites". */
const PROFILE_HOSTS = /\b(leetcode|hackerrank|hackerearth|codeforces|codechef|kaggle|medium|stack ?overflow|geeksforgeeks|topcoder|instagram|youtube)\b/;
/** Open enough for a model to answer from the resume, but still a yes / no. */
const EVIDENCE_QUESTION = /\b(experience|worked (with|on)|built|developed|familiar|proficien|knowledge|skills?|project|used)\b/;

/** Resolves one form field from saved data. The result is final unless `needsAi` is set. */
export function resolveField(q: QuestionInput, profile: CandidateProfileDto, opts: ResolveOptions = {}): FieldResolution {
  const r = resolveAny(q, profile, opts);
  // A single tick box can only be ticked or not: "Email" next to one is a choice of channel, not the address.
  if (r.answer && q.fieldType === 'checkbox' && !q.options?.length && !/^(yes|no|true|false)$/i.test(r.answer)) {
    return { type: r.type, missing: q.label };
  }
  return r;
}

function resolveAny(q: QuestionInput, profile: CandidateProfileDto, opts: ResolveOptions): FieldResolution {
  const type = classifyQuestion(q);
  if (type === 'file') return { type };
  const label = (q.label || '').toLowerCase();
  const rowKey = opts.semanticKey && ROW_KEY.test(opts.semanticKey) ? opts.semanticKey : undefined;
  const key = rowKey ?? inferSemanticKey(q.label, opts.name ?? '', (q.fieldType || 'text').toLowerCase());
  if (key && !isAutofillFieldEnabled(key, profile)) return { type, missing: 'turned off in Fields to autofill' };

  if (!rowKey) {
    if (isLongType(type)) return { type, needsAi: true };
    if (PERSONAL_ID.test(label) && !/^(your )?(full |complete )?name\b/.test(label)) return { type, missing: q.label };
    if (isThirdPartyField(label)) return { type, missing: q.label };
    const s = resolveStructured(type, q, profile);
    if (s) return s.answer ? { type, answer: s.answer, confidence: s.confidence ?? 'HIGH' } : { type, missing: s.missing ?? q.label };
    const host = label.match(PROFILE_HOSTS)?.[1].replace(/\s/g, '');
    if (host) {
      const link = profile.preferences?.links?.otherWebsites?.find((u) => u.toLowerCase().includes(host));
      return link ? { type, answer: link, confidence: 'HIGH' } : { type, missing: `${host} link` };
    }
  }

  if (key) {
    let value = mapSemanticValue(key, profile, opts.blockIndex ?? 0);
    if (value && (key === 'phone' && opts.splitPhone)) value = splitPhone(value).national;
    if (value && DATE_KEY.test(key)) {
      const kind = /Start/.test(key) ? 'start' : 'end';
      value = formatDateForControl(value, kind, { type: q.fieldType, placeholder: q.placeholder });
    }
    if (!value) {
      if (/^(educationDegree|educationFieldOfStudy|educationSchool|highestDegree|graduationDate|currentCompany|currentDesignation|skills|city|location|state|preferredLocations)$/.test(key)) {
        return { type, needsAi: true };
      }
      return { type, missing: q.label };
    }
    const matched = validateOption(value, q.options);
    if (matched) return { type, answer: matched, confidence: 'HIGH' };
    // The closest field of study or source is a judgement a model can make; a country or a yes/no is not.
    if (/^(education|highestDegree|defaultSource|skills|currentDesignation)/.test(key)) return { type, needsAi: true, known: value };
    return { type, missing: q.label };
  }

  const branch = /\b(branch|stream|speciali[sz]ation|field of study|discipline|major)\b/.test(label)
    ? profile.preferences?.academics?.branch || profile.educations?.[0]?.fieldOfStudy || undefined
    : undefined;
  if (branch) return { type, needsAi: true, known: branch };
  if (type === 'yes_no' && !EVIDENCE_QUESTION.test(label)) return { type, missing: q.label };
  if (type === 'numeric' || type === 'logistics' || q.fieldType === 'checkbox' || q.fieldType === 'date') return { type, missing: q.label };
  return { type, needsAi: true };
}

/**
 * Numbers the repeated rows of a form: a row starts again when a slot already seen in the current one comes up.
 * "Start Month" + "Start Year" and a single "Start Date" cover the same slot, so rows that mix those still count right.
 */
export function createRowCounter(): (key?: string) => number {
  const blocks: Record<string, { idx: number; seen: Set<string> }> = {};
  return (key) => {
    const m = key?.match(/^(experience|education)(?!Years)(.+?)(Month|Year|Date)?$/);
    if (!m) return 0;
    const [, group, slot, part] = m;
    const tokens = (part === 'Month' ? ['M'] : part === 'Year' ? ['Y'] : part === 'Date' ? ['M', 'Y'] : ['-']).map((p) => `${slot}:${p}`);
    const b = (blocks[group] ??= { idx: 0, seen: new Set<string>() });
    if (tokens.some((t) => b.seen.has(t))) {
      b.idx += 1;
      b.seen.clear();
    }
    tokens.forEach((t) => b.seen.add(t));
    return b.idx;
  };
}

/** Resolves every field of a form, counting repeated rows and splitting the phone number when needed. */
export function resolveFields(fields: FormField[], profile: CandidateProfileDto): Map<string, FieldResolution> {
  const rowOf = createRowCounter();
  const hasDial = fields.some((f) => inferSemanticKey(f.label, f.name ?? '', f.type) === 'phoneCountryCode');
  const out = new Map<string, FieldResolution>();
  for (const f of fields) {
    out.set(
      f.id,
      resolveField(
        { label: f.label, fieldType: f.type, options: f.options, placeholder: f.placeholder, maxLength: f.maxLength },
        profile,
        { name: f.name, semanticKey: f.semanticKey, blockIndex: rowOf(f.semanticKey), splitPhone: hasDial },
      ),
    );
  }
  return out;
}
