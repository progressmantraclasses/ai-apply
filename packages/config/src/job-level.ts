/**
 * Job type and experience level, worked out from a job's title, employment type and description.
 * One implementation shared by the API (stored on every job and used in SQL filters), the web app (badges)
 * and the extension (filtering startup-board listings).
 */

export type JobType = 'INTERNSHIP' | 'FULL_TIME' | 'PART_TIME' | 'CONTRACT' | 'UNKNOWN';
export type CareerLevel = 'INTERN' | 'FRESHER' | 'JUNIOR' | 'MID' | 'SENIOR' | 'UNKNOWN';

export interface JobLevelInfo {
  jobType: JobType;
  careerLevel: CareerLevel;
  /** Smallest years of experience the posting asks for; null when it does not say. */
  minYears: number | null;
  maxYears: number | null;
  /** Open to people with little or no experience (internships included). */
  fresherFriendly: boolean;
}

/** What a candidate wants to see. Empty `types` means everything. */
export type JobFilterType = 'INTERNSHIP' | 'FRESHER' | 'FULL_TIME';
export interface JobFilter {
  types: JobFilterType[];
  /** The candidate's own years of experience; jobs asking for more are hidden. */
  experience?: number | null;
}

export const JOB_FILTER_TYPES: Array<{ value: JobFilterType; label: string; hint: string }> = [
  { value: 'INTERNSHIP', label: 'Internship', hint: 'Intern, trainee and apprentice roles' },
  { value: 'FRESHER', label: 'Fresher / entry level', hint: 'Full-time roles open to 0-1 years of experience' },
  { value: 'FULL_TIME', label: 'Full-time', hint: 'Permanent roles of any level' },
];

// "Trainee" is deliberately not here: Graduate Engineer Trainee / Management Trainee are usually paid full-time fresher jobs.
const INTERN_RE = /\b(interns?|internships?|apprentice(?:ship)?s?|summer analyst|working student|werkstudent|co-?op)\b/i;
const TRAINEE_RE = /\btrainees?\b/i;
const SENIOR_TITLE_RE = /\b(senior|sr\.?|lead|staff|principal|head of|director|vp|vice president|distinguished|architect)\b/i;
const JUNIOR_TITLE_RE = /\b(junior|jr\.?|associate|entry[- ]level|graduate|fresher|freshers|new grad|early career|trainee|trainees)\b/i;
const FRESHER_CUE_RE =
  /\b(freshers?|fresh graduates?|entry[- ]level|new grads?|recent graduates?|campus (?:hiring|drive|recruitment)|graduate (?:engineer|trainee|program(?:me)?)|no (?:prior |previous |relevant |work )?experience(?: required| needed| necessary)?|0\s*[-–to]+\s*[12]\s*\+?\s*(?:years?|yrs?)|0\+?\s*(?:years?|yrs?)|less than (?:a|1|one) year)\b/i;

const YEARS = String.raw`(\d{1,2})`;
const RANGE_RE = new RegExp(String.raw`${YEARS}\s*(?:[-–—]|to)\s*${YEARS}\s*\+?\s*(?:years?|yrs?)`, 'i');
const SINGLE_AFTER = new RegExp(String.raw`${YEARS}\s*\+?\s*(?:years?|yrs?)[^.\n]{0,40}?\b(?:experience|exp)\b`, 'i');
const SINGLE_BEFORE = new RegExp(String.raw`\b(?:experience|exp)\b[^.\n]{0,30}?${YEARS}\s*\+?\s*(?:years?|yrs?)`, 'i');

/** First experience requirement mentioned in the text (headline requirements come first in most postings). */
export function extractExperienceYears(text: string): { min: number | null; max: number | null } {
  const t = text || '';
  const found: Array<{ at: number; min: number; max: number | null }> = [];
  const r = RANGE_RE.exec(t);
  if (r) {
    const lo = Number(r[1]);
    const hi = Number(r[2]);
    // "2-3 years" is an experience range only when experience is mentioned nearby; "1-2 years of age" is not.
    const around = t.slice(Math.max(0, r.index - 60), r.index + r[0].length + 60);
    if (lo <= hi && hi <= 30 && /experience|exp\b|fresher|entry|junior|senior/i.test(around)) found.push({ at: r.index, min: lo, max: hi });
  }
  for (const re of [SINGLE_AFTER, SINGLE_BEFORE]) {
    const m = re.exec(t);
    if (m) {
      const n = Number(m[1]);
      if (n <= 30) found.push({ at: m.index, min: n, max: null });
    }
  }
  if (!found.length) return { min: null, max: null };
  found.sort((a, b) => a.at - b.at);
  return { min: found[0].min, max: found[0].max };
}

function normaliseJobType(employmentType: string | null | undefined, title: string, description: string): JobType {
  const e = (employmentType || '').toLowerCase();
  const t = title.toLowerCase();
  if (INTERN_RE.test(e) || INTERN_RE.test(t)) return 'INTERNSHIP';
  if (/part[- ]?time/.test(e) || /part[- ]?time/.test(t)) return 'PART_TIME';
  if (/contract|freelance|temporary|temp\b|consult/.test(e) || /\b(contract|freelance)\b/.test(t)) return 'CONTRACT';
  if (/full[- ]?time|permanent|regular|employee/.test(e)) return 'FULL_TIME';
  // The employment field is often empty; the posting text usually says it.
  const head = description.slice(0, 1500).toLowerCase();
  if (/\b(internship|intern)\b/.test(head) && /\b(stipend|duration|months?)\b/.test(head) && /\b(intern|internship)\b/.test(t + ' ' + head.slice(0, 200))) return 'INTERNSHIP';
  if (/full[- ]?time/.test(head)) return 'FULL_TIME';
  if (/part[- ]?time/.test(head)) return 'PART_TIME';
  return 'UNKNOWN';
}

export function classifyJobLevel(input: { title: string; description?: string | null; employmentType?: string | null }): JobLevelInfo {
  const title = input.title || '';
  const description = input.description || '';
  const jobType = normaliseJobType(input.employmentType, title, description);
  const { min, max } = extractExperienceYears(`${title}\n${description}`);
  const seniorTitle = SENIOR_TITLE_RE.test(title);
  const juniorTitle = JUNIOR_TITLE_RE.test(title);
  const cue = FRESHER_CUE_RE.test(`${title}\n${description.slice(0, 4000)}`);

  let careerLevel: CareerLevel = 'UNKNOWN';
  if (jobType === 'INTERNSHIP') careerLevel = 'INTERN';
  else if (seniorTitle) careerLevel = 'SENIOR';
  else if (min !== null) careerLevel = min <= 1 ? 'FRESHER' : min <= 3 ? 'JUNIOR' : min <= 6 ? 'MID' : 'SENIOR';
  else if (cue || TRAINEE_RE.test(title) || /\b(graduate|fresher|freshers|new grad|entry[- ]level)\b/i.test(title)) careerLevel = 'FRESHER';
  else if (juniorTitle) careerLevel = 'JUNIOR';

  const fresherFriendly =
    careerLevel === 'INTERN' ||
    (!seniorTitle && (min !== null ? min <= 1 : cue || juniorTitle));

  return { jobType, careerLevel, minYears: jobType === 'INTERNSHIP' ? (min ?? 0) : min, maxYears: max, fresherFriendly };
}

/**
 * Does a classified job satisfy the filter? (The API expresses the same rules in SQL; keep them in step.)
 *
 *  - Internship: intern / trainee / apprentice roles.
 *  - Fresher / entry level: full-time style roles open to 0-1 years (internships are their own type).
 *  - Full-time: permanent roles of any level, including postings that do not state a type.
 *  - Experience: hides jobs that ask for more years than the candidate has. From 3 years up, entry-level and intern
 *    roles are hidden too unless the candidate explicitly asked for them.
 */
export function matchesJobFilter(info: JobLevelInfo, filter: JobFilter): boolean {
  const types = filter.types ?? [];
  if (types.length) {
    const ok = types.some((t) => {
      if (t === 'INTERNSHIP') return info.jobType === 'INTERNSHIP';
      if (t === 'FRESHER') return info.fresherFriendly && info.jobType !== 'INTERNSHIP';
      return info.jobType === 'FULL_TIME' || info.jobType === 'UNKNOWN';
    });
    if (!ok) return false;
  }
  const exp = filter.experience;
  if (exp != null && Number.isFinite(exp)) {
    if (info.minYears !== null && info.minYears > exp) return false;
    const askedForEntry = types.includes('FRESHER') || types.includes('INTERNSHIP');
    if (exp >= 3 && !askedForEntry && (info.careerLevel === 'INTERN' || info.careerLevel === 'FRESHER')) return false;
  }
  return true;
}

export function describeJobLevel(info: JobLevelInfo): string {
  if (info.careerLevel === 'INTERN') return 'Internship';
  const years =
    info.minYears === null ? '' : info.maxYears && info.maxYears > info.minYears ? `${info.minYears}-${info.maxYears} yrs` : info.minYears === 0 ? '0 yrs' : `${info.minYears}+ yrs`;
  if (info.fresherFriendly) return years ? `Fresher friendly, ${years}` : 'Fresher friendly';
  return years;
}

export function parseJobFilterTypes(value: string | null | undefined): JobFilterType[] {
  const valid = new Set<string>(JOB_FILTER_TYPES.map((t) => t.value));
  return (value || '')
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter((s): s is JobFilterType => valid.has(s));
}
