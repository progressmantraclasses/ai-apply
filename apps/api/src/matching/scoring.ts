import { MATCH_WEIGHTS } from '@applypilot/config';
import type {
  CandidatePreferences,
  MatchConfidence,
  MatchReason,
  MatchScoreBreakdown,
} from '@applypilot/shared-types';
import { extractMinimumExperienceYears } from '../ai/ai-provider';
import { extractJdKeywords, sameSkill } from '../ai/quality/skills';
import { classifyCompanyType } from '../career/company-type';
import { assessScamRisk } from './scam';

/* -------------------------------------------------------------------------- */
/* Role families                                                              */
/* -------------------------------------------------------------------------- */

interface RoleFamily {
  id: string;
  /** Matches a job title or a target role the candidate typed. */
  re: RegExp;
}

// Order matters only for readability; a title can belong to several families.
const ROLE_FAMILIES: RoleFamily[] = [
  {
    id: 'software',
    re: /\b(sde|swe|software|developer|programmer|full[- ]?stack|back[- ]?end|front[- ]?end|web dev|application (?:developer|engineer)|java|python developer|react|node|angular|mobile (?:developer|engineer)|android|ios|graduate engineer trainee|get\b|engineer trainee|technology analyst|systems? engineer|associate engineer|programmer analyst)\b/i,
  },
  { id: 'data', re: /\b(data (?:analyst|scientist|engineer|analytics)|machine learning|\bml\b|\bai\b|business intelligence|\bbi\b|analytics|nlp|computer vision|research (?:engineer|scientist))\b/i },
  { id: 'devops', re: /\b(devops|sre|site reliability|cloud (?:engineer|architect)|platform engineer|infrastructure|sysadmin|system administrator|network engineer)\b/i },
  { id: 'qa', re: /\b(qa|quality (?:assurance|analyst|engineer)|test(?:er|ing)? (?:engineer|analyst)|sdet|automation test)\b/i },
  { id: 'security', re: /\b(security|cyber|soc analyst|penetration|infosec)\b/i },
  { id: 'design', re: /\b(ui|ux|designer|design|graphic|figma|product design|creative)\b/i },
  { id: 'product', re: /\b(product (?:manager|owner|analyst)|\bapm\b|program manager|project manager|scrum)\b/i },
  { id: 'hr', re: /\b(hr|human resources?|talent acquisition|recruit(?:er|ment)|people (?:ops|operations|partner))\b/i },
  { id: 'sales', re: /\b(sales|business development|\bbdr?\b|\bsdr\b|account (?:executive|manager)|inside sales|growth)\b/i },
  { id: 'marketing', re: /\b(marketing|seo|content|social media|brand|copywriter|digital marketing|communications)\b/i },
  { id: 'finance', re: /\b(finance|financial|accountant|accounting|audit|tax|banking|investment|equity research|credit|treasury|\bca\b)\b/i },
  { id: 'support', re: /\b(customer (?:support|success|service|care)|support (?:engineer|executive|associate)|helpdesk|help desk|technical support|process associate|voice process|bpo)\b/i },
  { id: 'operations', re: /\b(operations?|supply chain|logistics|procurement|admin(?:istrator|istration)?|back office)\b/i },
  { id: 'mechanical', re: /\b(mechanical|manufacturing|production|civil|electrical|electronics|embedded|vlsi|hardware|mechatronics)\b/i },
];

const SENIORITY_WORDS = /\b(senior|sr\.?|junior|jr\.?|lead|staff|principal|associate|intern(?:ship)?|trainee|fresher|graduate|entry[- ]level|i{1,3}|iv|level \d)\b/gi;

export function roleFamiliesOf(text: string): string[] {
  const t = text || '';
  return ROLE_FAMILIES.filter((f) => f.re.test(t)).map((f) => f.id);
}

function titleTokens(text: string): string[] {
  return (text || '')
    .toLowerCase()
    .replace(SENIORITY_WORDS, ' ')
    .replace(/[^a-z0-9+#. ]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !['the', 'and', 'for', 'with', 'jobs', 'role'].includes(w));
}

export function scoreRole(params: {
  jobTitle: string;
  targetRoles: string[];
  currentDesignation?: string | null;
}): { score: number; known: boolean; note: string } {
  const targets = params.targetRoles.filter((r) => r.trim());
  if (!targets.length && params.currentDesignation) targets.push(params.currentDesignation);
  if (!targets.length) return { score: 60, known: false, note: 'No target role set' };

  const title = params.jobTitle.toLowerCase();
  const jobTokens = new Set(titleTokens(params.jobTitle));
  const jobFamilies = new Set(roleFamiliesOf(params.jobTitle));

  let best = 0;
  let bestNote = '';
  for (const target of targets) {
    const tl = target.toLowerCase().trim();
    let s = 0;
    if (tl && title.includes(tl)) {
      s = 100;
    } else {
      const tTokens = titleTokens(target);
      const overlap = tTokens.length ? tTokens.filter((t) => jobTokens.has(t)).length / tTokens.length : 0;
      const tFamilies = roleFamiliesOf(target);
      const shared = tFamilies.filter((f) => jobFamilies.has(f));
      if (shared.length) s = Math.max(s, 72 + Math.round(overlap * 24));
      else if (overlap > 0) s = Math.max(s, 35 + Math.round(overlap * 40));
      else if (!jobFamilies.size) s = Math.max(s, 45);
      else s = 18;
    }
    if (s > best) {
      best = s;
      bestNote = target;
    }
  }
  return { score: Math.min(100, best), known: true, note: bestNote };
}

/* -------------------------------------------------------------------------- */
/* Locations                                                                  */
/* -------------------------------------------------------------------------- */

const CITY_ALIASES: Array<{ cluster: string; names: string[] }> = [
  { cluster: 'bengaluru', names: ['bengaluru', 'bangalore', 'blr', 'whitefield', 'electronic city'] },
  { cluster: 'ncr', names: ['delhi', 'new delhi', 'noida', 'greater noida', 'gurugram', 'gurgaon', 'ghaziabad', 'faridabad', 'ncr', 'delhi ncr'] },
  { cluster: 'mumbai', names: ['mumbai', 'bombay', 'navi mumbai', 'thane', 'mmr', 'vashi', 'powai'] },
  { cluster: 'pune', names: ['pune', 'pimpri', 'chinchwad', 'hinjewadi', 'hinjawadi'] },
  { cluster: 'hyderabad', names: ['hyderabad', 'secunderabad', 'hitec city', 'cyberabad'] },
  { cluster: 'chennai', names: ['chennai', 'madras', 'sholinganallur'] },
  { cluster: 'kolkata', names: ['kolkata', 'calcutta', 'salt lake', 'howrah'] },
  { cluster: 'ahmedabad', names: ['ahmedabad', 'gandhinagar'] },
  { cluster: 'kochi', names: ['kochi', 'cochin', 'ernakulam', 'trivandrum', 'thiruvananthapuram', 'technopark'] },
  { cluster: 'jaipur', names: ['jaipur'] },
  { cluster: 'chandigarh', names: ['chandigarh', 'mohali', 'panchkula'] },
  { cluster: 'indore', names: ['indore'] },
  { cluster: 'lucknow', names: ['lucknow'] },
  { cluster: 'coimbatore', names: ['coimbatore'] },
];

export function cityClusters(text: string): string[] {
  const t = ` ${(text || '').toLowerCase().replace(/[^a-z ]/g, ' ')} `;
  const out = new Set<string>();
  for (const c of CITY_ALIASES) {
    if (c.names.some((n) => t.includes(` ${n} `))) out.add(c.cluster);
  }
  return [...out];
}

function locationTokens(text: string): string[] {
  return (text || '')
    .toLowerCase()
    .split(/[,/|;()]| or /)
    .map((s) => s.trim())
    .filter((s) => s.length > 2 && !/^(india|remote|hybrid|onsite|on-site|pan india)$/.test(s));
}

export function scoreLocation(params: {
  candidateLocation: string | null;
  preferences: CandidatePreferences | null;
  jobLocation: string | null;
  jobWorkMode: string | null;
}): { score: number; note: string; hardMismatch: boolean } {
  const prefs = params.preferences;
  const prefLocs = (prefs?.preferredJobLocations ?? []).filter(Boolean);
  const wantsRemote =
    prefLocs.some((l) => /remote/i.test(l)) || (prefs?.preferredWorkModes ?? []).some((m) => /remote/i.test(m)) || prefs?.screening?.remotePreference === 'remote';
  const relocate = prefs?.screening?.willingToRelocate === 'yes';
  const jobLoc = params.jobLocation || '';
  const isRemote = /remote|work from home|wfh/i.test(jobLoc) || /remote/i.test(params.jobWorkMode || '');
  const nonRemotePrefs = prefLocs.filter((l) => !/remote/i.test(l));
  const strict = prefs?.search?.onlyPreferredLocations === true;

  if (isRemote) {
    if (wantsRemote) return { score: 100, note: 'Remote, as you prefer', hardMismatch: false };
    return { score: strict && nonRemotePrefs.length ? 55 : 80, note: 'Remote role', hardMismatch: false };
  }

  const wanted = [...nonRemotePrefs, ...(params.candidateLocation ? [params.candidateLocation] : [])];
  if (!jobLoc.trim()) return { score: 60, note: 'Job location not stated', hardMismatch: false };
  if (!wanted.length) return { score: 60, note: 'Set preferred cities to improve this', hardMismatch: false };

  const jobClusters = new Set(cityClusters(jobLoc));
  const wantedClusters = new Set(wanted.flatMap((w) => cityClusters(w)));
  const jobTokens = locationTokens(jobLoc);
  const directHit = wanted.some((w) => {
    const wl = w.toLowerCase().trim();
    return wl.length > 2 && (jobLoc.toLowerCase().includes(wl) || jobTokens.some((jt) => wl.includes(jt)));
  });
  if (directHit) return { score: 100, note: `In ${jobLoc}`, hardMismatch: false };
  if ([...jobClusters].some((c) => wantedClusters.has(c))) return { score: 92, note: `Same city area (${jobLoc})`, hardMismatch: false };
  if (relocate) return { score: 55, note: `${jobLoc} (you are open to relocating)`, hardMismatch: false };
  return { score: strict ? 8 : 28, note: `${jobLoc} is outside your preferred cities`, hardMismatch: strict };
}

/* -------------------------------------------------------------------------- */
/* Experience / level                                                         */
/* -------------------------------------------------------------------------- */

export interface JobLevelColumns {
  minExperience?: number | null;
  maxExperience?: number | null;
  careerLevel?: string | null;
  fresherFriendly?: boolean | null;
  jobType?: string | null;
}

export function scoreExperience(params: {
  candidateYears: number | null;
  jobDescription: string;
  level?: JobLevelColumns;
}): { score: number; note: string } {
  const c = params.candidateYears;
  const lv = params.level ?? {};
  const level = lv.careerLevel ?? null;
  const entryJob = level === 'INTERN' || level === 'FRESHER' || lv.fresherFriendly === true;

  // Prefer stored columns; fall back to the text only when the job was saved before level columns existed.
  let min = lv.minExperience ?? null;
  if (min === null && level === null && lv.fresherFriendly == null) min = extractMinimumExperienceYears(params.jobDescription);

  if (c === null) {
    return { score: 70, note: 'Add your experience to see how well you fit' };
  }

  if (min !== null) {
    if (c >= min) {
      const over = c - Math.max(min, 0);
      if (entryJob && c >= 3) return { score: 30, note: `Entry-level role, you have ${c} yrs` };
      if (entryJob && c >= 2) return { score: 62, note: `Entry-level role, you have ${c} yrs` };
      if (over >= 6) return { score: 70, note: `Asks ${min}+ yrs, you have ${c}: likely overqualified` };
      return { score: 100, note: min === 0 ? 'Open to freshers' : `Meets ${min}+ yrs (you have ${c})` };
    }
    const gap = min - c;
    if (gap <= 0.5) return { score: 92, note: `Just under ${min}+ yrs` };
    if (gap <= 1) return { score: 78, note: `${gap} yr below the ${min}+ yrs asked` };
    return { score: Math.max(12, Math.round((c / min) * 100) - 10), note: `Asks ${min}+ yrs, you have ${c}` };
  }

  if (entryJob) {
    if (c <= 1) return { score: 100, note: 'Fresher friendly' };
    if (c <= 2) return { score: 82, note: 'Fresher friendly, you have a little extra experience' };
    return { score: c >= 3 ? 35 : 60, note: 'Entry-level role' };
  }
  if (level === 'SENIOR') return { score: c >= 6 ? 100 : c >= 4 ? 70 : 25, note: 'Senior role' };
  if (level === 'MID') return { score: c >= 3 && c <= 8 ? 100 : c >= 2 ? 70 : 35, note: 'Mid-level role' };
  if (level === 'JUNIOR') return { score: c >= 1 && c <= 4 ? 100 : c < 1 ? 70 : 65, note: 'Junior role' };
  return { score: 75, note: 'Experience not stated' };
}

/* -------------------------------------------------------------------------- */
/* Freshness / salary / employment                                            */
/* -------------------------------------------------------------------------- */

export function scoreFreshness(postedAt: Date | null | undefined, createdAt: Date | null | undefined, now = new Date()): { score: number; days: number | null } {
  const ref = postedAt ?? createdAt ?? null;
  if (!ref) return { score: 55, days: null };
  const days = Math.max(0, Math.floor((now.getTime() - new Date(ref).getTime()) / 86_400_000));
  if (days <= 3) return { score: 100, days };
  if (days <= 7) return { score: 92, days };
  if (days <= 14) return { score: 80, days };
  if (days <= 30) return { score: 65, days };
  if (days <= 45) return { score: 45, days };
  if (days <= 60) return { score: 30, days };
  return { score: 15, days };
}

export function scoreSalary(params: {
  preferences: CandidatePreferences | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
  isInternship: boolean;
}): { score: number; note: string | null; unpaid: boolean } {
  const s = params.preferences?.search;
  const top = params.salaryMax ?? params.salaryMin ?? null;
  const wantedMin = params.isInternship ? s?.minStipend : s?.minSalary;
  if (top === null) return { score: 70, note: null, unpaid: false };
  // Internship listings quote monthly stipends; anything very large is an annual figure, so convert it.
  const value = params.isInternship && top > 200_000 ? top / 12 : top;
  const unpaid = params.isInternship && value <= 0;
  if (!wantedMin) return { score: 75, note: null, unpaid };
  if (value >= wantedMin) return { score: 100, note: params.isInternship ? `Stipend ${Math.round(value)}/mo meets your minimum` : 'Pay meets your minimum', unpaid };
  const ratio = value / wantedMin;
  return { score: Math.max(10, Math.round(ratio * 80)), note: params.isInternship ? `Stipend ${Math.round(value)}/mo is below your minimum` : 'Pay is below your minimum', unpaid };
}

/* -------------------------------------------------------------------------- */
/* Dealbreakers                                                               */
/* -------------------------------------------------------------------------- */

export function checkDealbreakers(params: {
  preferences: CandidatePreferences | null;
  jobTitle: string;
  companyName: string;
  jobDescription: string;
  unpaid: boolean;
  isInternship: boolean;
}): string | null {
  const s = params.preferences?.search;
  if (!s) return null;
  const head = `${params.jobTitle}\n${params.jobDescription.slice(0, 700)}`.toLowerCase();
  for (const k of s.excludeKeywords ?? []) {
    const kw = k.toLowerCase().trim();
    if (kw && head.includes(kw)) return `Contains "${k}", which you excluded`;
  }
  const company = params.companyName.toLowerCase();
  for (const c of s.excludeCompanies ?? []) {
    const cl = c.toLowerCase().trim();
    if (cl && company.includes(cl)) return `${params.companyName} is on your excluded list`;
  }
  if (s.paidInternshipsOnly && params.isInternship && params.unpaid) return 'Unpaid internship';
  return null;
}

/* -------------------------------------------------------------------------- */
/* Skills                                                                     */
/* -------------------------------------------------------------------------- */

export function scoreSkills(params: {
  candidateSkills: string[];
  title: string;
  description: string;
}): {
  score: number;
  matched: string[];
  missing: string[];
  mustHaveTotal: number;
  mustHaveMatched: number;
  requiredTotal: number;
} {
  const kw = extractJdKeywords(`${params.title}\n${params.description}`);
  const has = (skill: string) => params.candidateSkills.some((c) => sameSkill(c, skill));
  const must = kw.mustHave;
  const nice = kw.niceToHave;
  const mustMatched = must.filter(has);
  const niceMatched = nice.filter(has);
  const matched = [...mustMatched, ...niceMatched];
  const missing = [...must.filter((s) => !has(s)), ...nice.filter((s) => !has(s))];
  const total = must.length * 3 + nice.length;
  let score: number;
  if (total > 0) score = Math.round(((mustMatched.length * 3 + niceMatched.length) / total) * 100);
  else score = params.candidateSkills.length > 0 ? 60 : 40;
  return {
    score,
    matched,
    missing,
    mustHaveTotal: must.length,
    mustHaveMatched: mustMatched.length,
    requiredTotal: must.length + nice.length,
  };
}

/* -------------------------------------------------------------------------- */
/* Full score                                                                 */
/* -------------------------------------------------------------------------- */

export interface ScoreInput {
  candidateSkills: string[];
  candidateExperienceYears: number | null;
  candidateLocation: string | null;
  candidateDesignation?: string | null;
  preferences: CandidatePreferences | null;
  job: {
    title: string;
    companyName: string;
    description: string;
    location: string | null;
    employmentType: string | null;
    workMode: string | null;
    salaryMin?: number | null;
    salaryMax?: number | null;
    postedAt?: Date | null;
    createdAt?: Date | null;
    companyType?: string | null;
  } & JobLevelColumns;
  now?: Date;
}

export interface ScoreResult {
  matchScore: number;
  matchedSkills: string[];
  missingSkills: string[];
  experienceCompatibility: string;
  locationCompatibility: string;
  scoreBreakdown: MatchScoreBreakdown;
  explanation: string;
  reasons: MatchReason[];
  confidence: MatchConfidence;
  companyType: string | null;
  scamSignals: string[];
  /** Set when a dealbreaker rule removes the job from recommendations. */
  excludedReason: string | null;
}

export function scoreJob(input: ScoreInput): ScoreResult {
  const { job, preferences } = input;
  const isInternship = job.jobType === 'INTERNSHIP' || job.careerLevel === 'INTERN' || /intern/i.test(job.title);

  const skills = scoreSkills({ candidateSkills: input.candidateSkills, title: job.title, description: job.description });
  const role = scoreRole({
    jobTitle: job.title,
    targetRoles: preferences?.targetRoles ?? [],
    currentDesignation: input.candidateDesignation,
  });
  const exp = scoreExperience({ candidateYears: input.candidateExperienceYears, jobDescription: job.description, level: job });
  const loc = scoreLocation({
    candidateLocation: input.candidateLocation,
    preferences,
    jobLocation: job.location,
    jobWorkMode: job.workMode,
  });
  const fresh = scoreFreshness(job.postedAt, job.createdAt, input.now);
  const sal = scoreSalary({ preferences, salaryMin: job.salaryMin, salaryMax: job.salaryMax, isInternship });

  const prefTypes = (preferences?.preferredEmploymentTypes ?? []).map((t) => t.toLowerCase());
  const empText = `${job.employmentType ?? ''} ${isInternship ? 'internship' : ''}`.toLowerCase();
  const empMatch = !job.employmentType && !isInternship ? true : prefTypes.length === 0 || prefTypes.some((t) => empText.includes(t.replace(/s$/, '')));
  const employmentPreferenceScore = empMatch ? 100 : 40;

  const w = MATCH_WEIGHTS;
  let total =
    skills.score * w.skills +
    role.score * w.role +
    exp.score * w.experience +
    loc.score * w.location +
    fresh.score * w.freshness +
    employmentPreferenceScore * w.employmentPreference +
    sal.score * w.salary;

  // Hard caps: a job missing most of its must-have skills, or in the wrong field, can never look like a great match.
  if (skills.mustHaveTotal >= 3 && skills.mustHaveMatched / skills.mustHaveTotal < 0.4) total = Math.min(total, 55);
  if (role.known && role.score < 30) total = Math.min(total, 45);
  if (exp.score <= 30) total = Math.min(total, 60);

  const wantedTypes = preferences?.search?.companyTypes ?? [];
  const companyType = job.companyType ?? classifyCompanyType(job.companyName, job.description);
  let companyNote: MatchReason | null = null;
  if (wantedTypes.length && companyType) {
    if ((wantedTypes as string[]).includes(companyType)) {
      total += 4;
      companyNote = { tone: 'good', text: `${companyType.toLowerCase()} company, as you prefer` };
    } else {
      total -= 12;
      companyNote = { tone: 'warn', text: `${companyType.toLowerCase()} company (you prefer ${wantedTypes.join('/').toLowerCase()})` };
    }
  }

  const scam = assessScamRisk(`${job.title}
${job.description}`);
  if (scam.risk === 'LOW') total = Math.min(total, 50);

  const excludedReason =
    (scam.risk === 'HIGH' ? `Possible scam: ${scam.signals[0]}` : null) ??
    checkDealbreakers({
      preferences,
      jobTitle: job.title,
      companyName: job.companyName,
      jobDescription: job.description,
      unpaid: sal.unpaid,
      isInternship,
    }) ?? (loc.hardMismatch ? 'Outside your preferred cities' : null);

  const matchScore = excludedReason ? 0 : Math.max(0, Math.min(100, Math.round(total)));

  const thin = job.description.trim().length < 150;
  const confidence: MatchConfidence =
    thin || skills.requiredTotal === 0 ? 'LOW' : skills.requiredTotal >= 3 && job.description.length >= 300 && role.known ? 'HIGH' : 'MEDIUM';

  const reasons: MatchReason[] = [];
  if (skills.matched.length) reasons.push({ tone: 'good', text: `Skills you have: ${skills.matched.slice(0, 5).join(', ')}` });
  const missingMust = skills.missing.slice(0, 3);
  if (missingMust.length) reasons.push({ tone: skills.mustHaveTotal && skills.mustHaveMatched / skills.mustHaveTotal < 0.5 ? 'bad' : 'warn', text: `Missing: ${missingMust.join(', ')}` });
  if (role.known) reasons.push({ tone: role.score >= 70 ? 'good' : role.score >= 45 ? 'warn' : 'bad', text: role.score >= 70 ? `Fits your target role (${role.note})` : 'Different field from your target roles' });
  reasons.push({ tone: exp.score >= 80 ? 'good' : exp.score >= 55 ? 'warn' : 'bad', text: exp.note });
  reasons.push({ tone: loc.score >= 80 ? 'good' : loc.score >= 50 ? 'warn' : 'bad', text: loc.note });
  if (fresh.days !== null) reasons.push({ tone: fresh.days <= 7 ? 'good' : fresh.days <= 30 ? 'warn' : 'bad', text: fresh.days === 0 ? 'Posted today' : `Posted ${fresh.days} day${fresh.days === 1 ? '' : 's'} ago` });
  if (sal.note) reasons.push({ tone: sal.score >= 90 ? 'good' : 'warn', text: sal.note });
  if (companyNote) reasons.push(companyNote);
  if (scam.risk === 'LOW') reasons.push({ tone: 'warn', text: `Be careful: ${scam.signals.join('; ')}` });
  if (excludedReason) reasons.unshift({ tone: 'bad', text: excludedReason });
  if (confidence === 'LOW') reasons.push({ tone: 'warn', text: 'Short job description, so this score is a rough guess' });

  const scoreBreakdown: MatchScoreBreakdown = {
    skillsScore: skills.score,
    experienceScore: exp.score,
    locationScore: loc.score,
    employmentPreferenceScore,
    roleScore: role.score,
    freshnessScore: fresh.score,
    salaryScore: sal.score,
    weights: { ...w },
  };

  return {
    matchScore,
    matchedSkills: skills.matched,
    missingSkills: skills.missing,
    experienceCompatibility: exp.note,
    locationCompatibility: loc.note,
    scoreBreakdown,
    explanation: buildExplanation(matchScore, reasons, excludedReason),
    reasons,
    confidence,
    companyType,
    scamSignals: scam.signals,
    excludedReason,
  };
}

function buildExplanation(score: number, reasons: MatchReason[], excluded: string | null): string {
  if (excluded) return `Hidden from your picks: ${excluded}.`;
  const good = reasons.filter((r) => r.tone === 'good').slice(0, 2).map((r) => r.text);
  const bad = reasons.filter((r) => r.tone !== 'good').slice(0, 2).map((r) => r.text);
  const head = score >= 75 ? 'Strong match' : score >= 55 ? 'Decent match' : 'Weak match';
  return `${head} (${score}%). ${good.length ? `Good: ${good.join('; ')}. ` : ''}${bad.length ? `Watch: ${bad.join('; ')}.` : ''}`.trim();
}

/** A one-line, honest suggestion the candidate can use if (and only if) they truly have the skill. */
export function buildResumeGaps(missing: string[], limit = 4): Array<{ skill: string; suggestion: string }> {
  return missing.slice(0, limit).map((skill) => ({
    skill,
    suggestion: `If you have used ${skill}, add it to your Skills section and mention one project or task where you applied it. If not, a short project using ${skill} would close this gap.`,
  }));
}

/** Collapses duplicates of the same posting listed through different sources. */
export function dedupeKey(job: { companyName: string; title: string; location: string | null }): string {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const loc = cityClusters(job.location || '')[0] ?? norm(job.location || '').slice(0, 20);
  return `${norm(job.companyName)}|${norm(job.title)}|${loc}`;
}
