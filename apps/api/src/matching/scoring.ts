import { MATCH_WEIGHTS, classifyJobLevel, extractExperienceYears } from '@applypilot/config';
import type {
  CandidatePreferences,
  MatchConfidence,
  MatchReason,
  MatchScoreBreakdown,
} from '@applypilot/shared-types';
import { skillCategory } from '../ai/quality/skills';
import { classifyCompanyType } from '../career/company-type';
import { type EligibilityRequirements, checkEligibility, extractEligibility } from '../career/eligibility';
import { type CandidateSkillIndex, type JdSkills, extractJdSkills, indexCandidateSkills, mentions } from './jd-skills';
import { type ScamAssessment, assessScamRisk } from './scam';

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
    re: /\b(sde|swe|software|developer|programmer|full[- ]?stack|back[- ]?end|front[- ]?end|web dev|application (?:developer|engineer)|java|python developer|react|node|angular|mobile (?:developer|engineer)|android|ios|graduate engineer trainee|get\b|engineer trainee|technology analyst|systems? engineer|associate engineer|programmer analyst|(?:staff|principal|founding|product) engineer)\b/i,
  },
  { id: 'data', re: /\b(data (?:analyst|scientist|engineer|analytics)|machine learning|\bml\b|\bai\b|business intelligence|business analyst|reporting analyst|mis executive|\bbi\b|analytics|nlp|computer vision|research (?:engineer|scientist))\b/i },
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
  { id: 'education', re: /\b(teacher|teaching|tutor|lecturer|professor|faculty|educator|academic (?:counsell?or|associate))\b/i },
  { id: 'healthcare', re: /\b(nurse|nursing|doctor|physician|pharmac(?:ist|y)|medical|clinical|physiotherapist|lab technician)\b/i },
  { id: 'legal', re: /\b(legal|lawyer|advocate|paralegal|company secretary|compliance)\b/i },
  { id: 'hospitality', re: /\b(chef|cook|hotel|hospitality|restaurant|barista|housekeeping|front office|store (?:manager|associate)|retail|cashier)\b/i },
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

// "Student" or "Fresher" as a designation says nothing about the field the person wants to work in.
const NOT_A_ROLE = new Set(['student', 'undergraduate', 'postgraduate', 'final', 'year', 'college', 'university', 'engineering', 'b.tech', 'btech', 'b.e', 'b.e.', 'm.tech', 'mca', 'bca', 'b.sc', 'b.com', 'mba', 'seeker', 'job', 'looking', 'aspiring', 'unemployed', 'self', 'employed', 'freelancer', 'none', 'n/a', 'currently', 'recent', 'freshers', 'candidate']);

export function isRealRole(text: string | null | undefined): boolean {
  if (!text?.trim()) return false;
  return roleFamiliesOf(text).length > 0 || titleTokens(text).some((t) => !NOT_A_ROLE.has(t));
}

interface TargetRole {
  name: string;
  lower: string;
  tokens: string[];
  families: string[];
}

function prepareTargets(targetRoles: string[], designation?: string | null): TargetRole[] {
  const targets = targetRoles.filter((r) => r.trim());
  if (!targets.length && isRealRole(designation)) targets.push(designation as string);
  return targets.map((name) => ({ name, lower: name.toLowerCase().trim(), tokens: titleTokens(name), families: roleFamiliesOf(name) }));
}

const TECH_ROLE_FAMILIES = ['software', 'data', 'devops', 'qa', 'security'];

function scoreRoleFor(targets: TargetRole[], title: string, jobTokens: Set<string>, jobFamilies: string[], techCandidate = false) {
  if (!targets.length) {
    // No role stated: a technical skill list still says that an HR or sales opening is unlikely to be wanted.
    const offField = techCandidate && jobFamilies.length > 0 && !jobFamilies.some((f) => TECH_ROLE_FAMILIES.includes(f));
    return { score: offField ? 35 : 60, known: false, note: 'No target role set' };
  }
  let best = 0;
  let bestNote = '';
  for (const t of targets) {
    let s: number;
    if (t.lower && mentions(title, t.lower)) {
      s = 100;
    } else {
      const overlap = t.tokens.length ? t.tokens.filter((x) => jobTokens.has(x)).length / t.tokens.length : 0;
      if (t.families.some((f) => jobFamilies.includes(f))) s = 72 + Math.round(overlap * 24);
      else if (overlap > 0) s = 35 + Math.round(overlap * 40);
      else if (!jobFamilies.length) s = 45;
      // Both fields are known and differ: a real mismatch. An unrecognised target is only a likely one.
      else s = t.families.length ? 18 : 32;
    }
    if (s > best) {
      best = s;
      bestNote = t.name;
    }
  }
  return { score: Math.min(100, best), known: true, note: bestNote };
}

export function scoreRole(params: {
  jobTitle: string;
  targetRoles: string[];
  currentDesignation?: string | null;
}): { score: number; known: boolean; note: string } {
  return scoreRoleFor(
    prepareTargets(params.targetRoles, params.currentDesignation),
    params.jobTitle.toLowerCase(),
    new Set(titleTokens(params.jobTitle)),
    roleFamiliesOf(params.jobTitle),
  );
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

const COUNTRIES: Array<{ id: string; label: string; re: RegExp }> = [
  { id: 'IN', label: 'India', re: /\b(?:india|bharat)\b/i },
  { id: 'US', label: 'the US', re: /\b(?:united states|usa|america)\b|\bU\.?S\.?(?![a-z])/i },
  { id: 'CA', label: 'Canada', re: /\bcanada\b/i },
  { id: 'GB', label: 'the UK', re: /\b(?:united kingdom|england|scotland|uk)\b/i },
  { id: 'AU', label: 'Australia', re: /\baustralia\b/i },
  { id: 'DE', label: 'Germany', re: /\bgermany\b/i },
  { id: 'FR', label: 'France', re: /\bfrance\b/i },
  { id: 'NL', label: 'the Netherlands', re: /\bnetherlands\b/i },
  { id: 'IE', label: 'Ireland', re: /\bireland\b/i },
  { id: 'ES', label: 'Spain', re: /\bspain\b/i },
  { id: 'PL', label: 'Poland', re: /\bpoland\b/i },
  { id: 'BR', label: 'Brazil', re: /\bbrazil\b/i },
  { id: 'MX', label: 'Mexico', re: /\bmexico\b/i },
  { id: 'SG', label: 'Singapore', re: /\bsingapore\b/i },
  { id: 'AE', label: 'the UAE', re: /\b(?:uae|united arab emirates|dubai|abu dhabi)\b/i },
  { id: 'JP', label: 'Japan', re: /\bjapan\b/i },
  { id: 'PH', label: 'the Philippines', re: /\bphilippines\b/i },
];

// Bigger than a city: sharing one of these does not make two places the same.
const REGIONS = new Set(
  (
    'andhra pradesh,arunachal pradesh,assam,bihar,chhattisgarh,gujarat,haryana,himachal pradesh,jharkhand,karnataka,kerala,madhya pradesh,maharashtra,manipur,meghalaya,mizoram,nagaland,odisha,punjab,rajasthan,sikkim,tamil nadu,telangana,tripura,uttar pradesh,uttarakhand,west bengal,' +
    'california,texas,florida,washington,massachusetts,illinois,georgia,colorado,virginia,north carolina,new jersey,pennsylvania,ohio,arizona,oregon,michigan,utah,ontario,british columbia,alberta,quebec,new south wales,victoria,queensland'
  ).split(','),
);

interface Place {
  cities: string[];
  regions: string[];
  clusters: string[];
  countries: string[];
}

function parsePlace(text: string): Place {
  const parts = (text || '')
    .toLowerCase()
    .split(/[,/|;()&\n]| - | – | or | and /)
    .map((s) => s.trim())
    .filter((s) => s.length > 2 && !/^(remote|hybrid|on-?site|pan[- ]india|anywhere|multiple locations?|work from (?:home|office)|wfh)$/.test(s));
  const clusters = cityClusters(text);
  const countries = COUNTRIES.filter((c) => c.re.test(text)).map((c) => c.id);
  const regions = parts.filter((p) => REGIONS.has(p));
  // Every listed city cluster is an Indian metro.
  if (clusters.length && !countries.length) countries.push('IN');
  return { cities: parts.filter((p) => !REGIONS.has(p) && !COUNTRIES.some((c) => c.re.test(p) && p.replace(c.re, '').trim().length < 3)), regions, clusters, countries };
}

function samePlace(a: Place, b: Place): 'city' | 'area' | null {
  const pad = (s: string) => ` ${s.replace(/[^a-z0-9 ]/g, ' ')} `;
  if (a.cities.some((x) => b.cities.some((y) => pad(x).includes(pad(y)) || pad(y).includes(pad(x))))) return 'city';
  return a.clusters.some((c) => b.clusters.includes(c)) ? 'area' : null;
}

interface PreparedLocation {
  preferred: Place[];
  home: Place | null;
  countries: Set<string>;
  wantsRemote: boolean;
  remoteOnly: boolean;
  wantsOnsite: boolean;
  relocate: boolean;
  strict: boolean;
}

function prepareLocation(candidateLocation: string | null, prefs: CandidatePreferences | null): PreparedLocation {
  const prefLocs = (prefs?.preferredJobLocations ?? []).filter(Boolean);
  const cities = prefLocs.filter((l) => !/remote/i.test(l));
  const modes = prefs?.preferredWorkModes ?? [];
  const mode = prefs?.screening?.remotePreference;
  const wantsRemote = prefLocs.some((l) => /remote/i.test(l)) || modes.some((m) => /remote/i.test(m)) || mode === 'remote';
  const home = candidateLocation?.trim() ? parsePlace(candidateLocation) : null;
  const preferred = cities.map(parsePlace);
  const countries = new Set([...preferred, ...(home ? [home] : []), parsePlace(prefs?.address?.country ?? '')].flatMap((p) => p.countries));
  if (prefs?.screening?.authorizedToWorkUS === 'yes') countries.add('US');
  if (prefs?.screening?.authorizedToWorkCanada === 'yes') countries.add('CA');
  return {
    preferred,
    home,
    countries,
    wantsRemote,
    remoteOnly: mode === 'remote' || (wantsRemote && !cities.length && modes.every((m) => /remote/i.test(m))),
    wantsOnsite: mode === 'onsite' || (modes.length > 0 && modes.every((m) => /on-?site|office/i.test(m))),
    relocate: prefs?.screening?.willingToRelocate === 'yes',
    strict: prefs?.search?.onlyPreferredLocations === true,
  };
}

interface JobPlace {
  text: string;
  place: Place;
  isRemote: boolean;
  isHybrid: boolean;
}

function prepareJobPlace(location: string | null, workMode: string | null): JobPlace {
  const text = (location || '').trim();
  return {
    text,
    place: parsePlace(text),
    isRemote: /remote|work from home|wfh/i.test(text) || /remote/i.test(workMode || ''),
    isHybrid: /hybrid/i.test(text) || /hybrid/i.test(workMode || ''),
  };
}

type LocationScore = { score: number; note: string; hardMismatch: boolean; /** Tied to a country the candidate has no link to. */ foreign?: boolean };

function scoreLocationFor(c: PreparedLocation, job: JobPlace): LocationScore {
  const { place, text } = job;
  const foreign = place.countries.length > 0 && c.countries.size > 0 && !place.countries.some((x) => c.countries.has(x));
  if (job.isRemote) {
    if (foreign) {
      const label = COUNTRIES.find((x) => x.id === place.countries[0])?.label ?? text;
      return { score: 25, note: `Remote, but listed for ${label}`, hardMismatch: c.strict, foreign: true };
    }
    if (c.wantsRemote) return { score: 100, note: 'Remote, as you prefer', hardMismatch: false };
    return { score: (c.strict && c.preferred.length) || c.wantsOnsite ? 55 : 80, note: 'Remote role', hardMismatch: false };
  }
  if (!text) return { score: 60, note: 'Job location not stated', hardMismatch: false };
  if (!c.preferred.length && !c.home) {
    if (c.remoteOnly) return { score: 40, note: `${job.isHybrid ? 'Hybrid' : 'On-site'} in ${text}, you prefer remote`, hardMismatch: false };
    return { score: 60, note: 'Set preferred cities to improve this', hardMismatch: false };
  }

  const wanted = c.preferred.length ? c.preferred : [c.home as Place];
  let hit: LocationScore | null = null;
  if (wanted.some((w) => samePlace(w, place) === 'city')) hit = { score: 100, note: `In ${text}`, hardMismatch: false };
  else if (wanted.some((w) => samePlace(w, place) === 'area')) hit = { score: 92, note: `Same city area (${text})`, hardMismatch: false };
  else if (c.preferred.length && c.home && samePlace(c.home, place)) hit = { score: 78, note: `${text}, where you live now`, hardMismatch: c.strict };
  if (hit) return c.remoteOnly ? { ...hit, score: Math.min(hit.score, job.isHybrid ? 72 : 60), note: `${hit.note}, but you prefer remote` } : hit;

  // "India" or "Maharashtra" alone: could be the candidate's city, so it is neither a hit nor a miss.
  if (!place.cities.length && !place.clusters.length && !foreign) {
    if (/pan[- ]india|multiple locations?|anywhere/i.test(text)) return { score: 75, note: text, hardMismatch: false };
    const regionHit = place.regions.some((r) => wanted.some((w) => w.regions.includes(r)));
    if (regionHit || (!place.regions.length && place.countries.length)) return { score: 72, note: `${text} (city not stated)`, hardMismatch: false };
  }
  if (c.relocate && !foreign) return { score: 55, note: `${text} (you are open to relocating)`, hardMismatch: false };
  return {
    score: c.strict ? 8 : foreign ? 15 : 28,
    note: c.preferred.length ? `${text} is outside your preferred cities` : `${text} is not near you`,
    hardMismatch: c.strict,
    foreign: foreign && !c.relocate,
  };
}

export function scoreLocation(params: {
  candidateLocation: string | null;
  preferences: CandidatePreferences | null;
  jobLocation: string | null;
  jobWorkMode: string | null;
}): LocationScore {
  return scoreLocationFor(prepareLocation(params.candidateLocation, params.preferences), prepareJobPlace(params.jobLocation, params.jobWorkMode));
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

const yrs = (n: number) => String(Math.round(n * 10) / 10);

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
  let max = lv.maxExperience ?? null;
  if (min === null && level === null) ({ min, max } = extractExperienceYears(params.jobDescription));

  if (c === null) {
    return { score: 70, note: 'Add your experience to see how well you fit' };
  }

  if (min !== null) {
    const asked = max !== null && max > min ? `${yrs(min)}-${yrs(max)} yrs` : `${yrs(min)}+ yrs`;
    if (c >= min) {
      if (level === 'INTERN' && c >= 2) return { score: 30, note: `Internship, you have ${yrs(c)} yrs` };
      if (max !== null && max > min) {
        const over = c - max;
        if (over <= 0.5) return { score: 100, note: min === 0 && c < 1 ? 'Open to freshers' : `Asks ${asked}, you have ${yrs(c)}` };
        return { score: over <= 1 ? 85 : over <= 2 ? 65 : over <= 4 ? 45 : 25, note: `Asks ${asked}, you have ${yrs(c)}: likely overqualified` };
      }
      const over = c - min;
      if (entryJob && c >= 3) return { score: 30, note: `Entry-level role, you have ${yrs(c)} yrs` };
      if (entryJob && c >= 2) return { score: 62, note: `Entry-level role, you have ${yrs(c)} yrs` };
      if (over >= 6 && level !== 'SENIOR') return { score: over >= 8 ? 50 : 70, note: `Asks ${asked}, you have ${yrs(c)}: likely overqualified` };
      return { score: 100, note: min === 0 ? 'Open to freshers' : `Meets ${asked} (you have ${yrs(c)})` };
    }
    const gap = min - c;
    if (gap <= 0.5) return { score: 92, note: `Just under ${asked}` };
    if (gap <= 1) return { score: 78, note: `${yrs(gap)} yr below the ${asked} asked` };
    return { score: Math.max(12, Math.round((c / min) * 100) - 10), note: `Asks ${asked}, you have ${yrs(c)}` };
  }

  if (entryJob) {
    if (c <= 1) return { score: 100, note: 'Fresher friendly' };
    if (c <= 2) return { score: 82, note: 'Fresher friendly, you have a little extra experience' };
    return { score: c >= 3 ? 35 : 60, note: 'Entry-level role' };
  }
  if (level === 'SENIOR') return { score: c >= 6 ? 100 : c >= 4 ? 70 : c >= 2 ? 25 : 12, note: 'Senior role' };
  if (level === 'MID') return { score: c >= 3 && c <= 8 ? 100 : c >= 2 ? 70 : 35, note: 'Mid-level role' };
  if (level === 'JUNIOR') return { score: c >= 1 && c <= 4 ? 100 : c < 1 ? 70 : c <= 6 ? 65 : 40, note: 'Junior role' };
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
  currency?: string | null;
}): { score: number; note: string | null; unpaid: boolean } {
  const s = params.preferences?.search;
  const top = params.salaryMax ?? params.salaryMin ?? null;
  const wantedMin = params.isInternship ? s?.minStipend : s?.minSalary;
  if (top === null) return { score: 70, note: null, unpaid: false };
  // Internship listings quote monthly stipends; anything very large is an annual figure, so convert it.
  const value = params.isInternship && top > 200_000 ? top / 12 : top;
  const unpaid = params.isInternship && value <= 0;
  // Minimums are entered in the candidate's own currency (INR unless they said otherwise); never compare across currencies.
  const own = (params.preferences?.screening?.salaryCurrency || 'INR').trim().toUpperCase();
  if (params.currency && params.currency.trim().toUpperCase() !== own) return { score: 70, note: null, unpaid };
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
    if (kw && mentions(head, kw)) return `Contains "${k}", which you excluded`;
  }
  const company = params.companyName.toLowerCase();
  for (const c of s.excludeCompanies ?? []) {
    const cl = c.toLowerCase().trim();
    if (cl && mentions(company, cl)) return `${params.companyName} is on your excluded list`;
  }
  if (s.paidInternshipsOnly && params.isInternship && params.unpaid) return 'Unpaid internship';
  return null;
}

/* -------------------------------------------------------------------------- */
/* Skills                                                                     */
/* -------------------------------------------------------------------------- */

export interface SkillScore {
  score: number;
  matched: string[];
  missing: string[];
  mustHaveTotal: number;
  mustHaveMatched: number;
  requiredTotal: number;
}

/** Weight at which the posting names enough skills (three must-haves) for the overlap to be trusted fully. */
const FULL_EVIDENCE = 9;

function scoreSkillsFor(c: CandidateSkillIndex, jd: JdSkills, lowerText: string): SkillScore {
  const has = (s: string) => c.known.has(s);
  const mustMatched = jd.must.filter(has);
  const niceMatched = jd.nice.filter(has);
  // Skills the taxonomy does not know (accounting, teaching, trades...) still count when the posting names them.
  const custom = c.custom.filter((s) => mentions(lowerText, s.lower)).map((s) => s.name);
  const mustTotal = jd.must.length + custom.length;
  const total = mustTotal * 3 + jd.nice.length;
  const neutral = c.hasAny ? 60 : 40;
  let score = neutral;
  if (total > 0) {
    const raw = (((mustMatched.length + custom.length) * 3 + niceMatched.length) / total) * 100;
    // One or two recognised words say little about the job, so stay near neutral instead of jumping to 0 or 100.
    const trust = Math.min(1, total / FULL_EVIDENCE);
    score = Math.round(raw * trust + neutral * (1 - trust));
  }
  return {
    score,
    matched: [...mustMatched, ...custom, ...niceMatched],
    missing: [...jd.must.filter((s) => !has(s)), ...jd.nice.filter((s) => !has(s))],
    mustHaveTotal: mustTotal,
    mustHaveMatched: mustMatched.length + custom.length,
    requiredTotal: mustTotal + jd.nice.length,
  };
}

export function scoreSkills(params: { candidateSkills: string[]; title: string; description: string }): SkillScore {
  return scoreSkillsFor(
    indexCandidateSkills(params.candidateSkills),
    extractJdSkills(params.title, params.description, roleFamiliesOf(params.title)),
    `${params.title}\n${params.description}`.toLowerCase(),
  );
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
    currency?: string | null;
    postedAt?: Date | null;
    createdAt?: Date | null;
    companyType?: string | null;
  } & JobLevelColumns;
  now?: Date;
}

export type ScorableJob = ScoreInput['job'];

/** Everything about a posting that does not depend on who is looking at it. Safe to share between users. */
export interface JobFeatures {
  /** Title + description, lower-cased. */
  lowerText: string;
  descriptionLength: number;
  titleLower: string;
  titleTokens: Set<string>;
  families: string[];
  skills: JdSkills;
  level: JobLevelColumns;
  isInternship: boolean;
  employment: EmploymentClass | null;
  place: JobPlace;
  scam: ScamAssessment;
  companyType: string | null;
  eligibility: EligibilityRequirements;
}

type EmploymentClass = 'INTERNSHIP' | 'PART_TIME' | 'CONTRACT' | 'FULL_TIME';

function employmentClass(text: string | null | undefined): EmploymentClass | null {
  const t = (text || '').toLowerCase();
  if (/\b(intern|internship|interns|internships|trainee)\b/.test(t)) return 'INTERNSHIP';
  if (/part[-_ ]?time/.test(t)) return 'PART_TIME';
  if (/contract|freelance|temporary/.test(t)) return 'CONTRACT';
  if (/full[-_ ]?time|permanent|regular/.test(t)) return 'FULL_TIME';
  return null;
}

export function jobFeatures(job: ScorableJob): JobFeatures {
  const description = job.description || '';
  const text = `${job.title}\n${description}`;
  const families = roleFamiliesOf(job.title);
  let level: JobLevelColumns = job;
  if (job.jobType == null && job.careerLevel == null && job.minExperience == null) {
    // Saved before the level columns existed, or not saved at all (page open in the extension).
    const info = classifyJobLevel(job);
    level = { jobType: info.jobType, careerLevel: info.careerLevel, minExperience: info.minYears, maxExperience: info.maxYears, fresherFriendly: info.fresherFriendly };
  }
  const isInternship = level.jobType === 'INTERNSHIP' || level.careerLevel === 'INTERN' || /\bintern(?:s|ship|ships)?\b/i.test(job.title);
  return {
    lowerText: text.toLowerCase(),
    descriptionLength: description.trim().length,
    titleLower: job.title.toLowerCase(),
    titleTokens: new Set(titleTokens(job.title)),
    families,
    skills: extractJdSkills(job.title, description, families),
    level: { jobType: level.jobType, careerLevel: level.careerLevel, minExperience: level.minExperience, maxExperience: level.maxExperience, fresherFriendly: level.fresherFriendly },
    isInternship,
    employment: isInternship ? 'INTERNSHIP' : (employmentClass(job.employmentType) ?? employmentClass(level.jobType)),
    place: prepareJobPlace(job.location, job.workMode),
    scam: assessScamRisk(text),
    companyType: job.companyType ?? classifyCompanyType(job.companyName, description),
    eligibility: extractEligibility(text),
  };
}

export type CandidateInput = Omit<ScoreInput, 'job' | 'now'>;

/** Candidate facts worked out once per request instead of once per job. */
export interface PreparedCandidate {
  skills: CandidateSkillIndex;
  /** Has at least two programming, database, cloud or framework skills. */
  technical: boolean;
  years: number | null;
  location: PreparedLocation;
  targets: TargetRole[];
  employment: EmploymentClass[];
  preferences: CandidatePreferences | null;
}

export function prepareCandidate(input: CandidateInput): PreparedCandidate {
  const prefs = input.preferences;
  const skills = indexCandidateSkills(input.candidateSkills);
  return {
    skills,
    technical: [...skills.known].filter((s) => ['language', 'framework', 'database', 'cloud'].includes(skillCategory(s) ?? '')).length >= 2,
    years: input.candidateExperienceYears,
    location: prepareLocation(input.candidateLocation, prefs),
    targets: prepareTargets(prefs?.targetRoles ?? [], input.candidateDesignation),
    employment: (prefs?.preferredEmploymentTypes ?? []).map(employmentClass).filter((x): x is EmploymentClass => x !== null),
    preferences: prefs,
  };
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
  return scorePrepared(prepareCandidate(input), input.job, jobFeatures(input.job), input.now);
}

export function scorePrepared(candidate: PreparedCandidate, job: Omit<ScorableJob, 'description'>, features: JobFeatures, now?: Date): ScoreResult {
  const { preferences } = candidate;
  const { isInternship, scam, companyType } = features;

  const skills = scoreSkillsFor(candidate.skills, features.skills, features.lowerText);
  const role = scoreRoleFor(candidate.targets, features.titleLower, features.titleTokens, features.families, candidate.technical);
  const exp = scoreExperience({ candidateYears: candidate.years, jobDescription: '', level: features.level });
  const loc = scoreLocationFor(candidate.location, features.place);
  const fresh = scoreFreshness(job.postedAt, job.createdAt, now);
  const sal = scoreSalary({ preferences, salaryMin: job.salaryMin, salaryMax: job.salaryMax, isInternship, currency: job.currency });

  const empMatch = !features.employment || !candidate.employment.length || candidate.employment.includes(features.employment);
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
  if (loc.foreign) total = Math.min(total, 55);
  // Someone starting out cannot get a senior role, however well the keywords line up.
  if (candidate.years !== null && candidate.years < 2 && features.level.careerLevel === 'SENIOR') total = Math.min(total, 40);

  // Batch, CGPA and backlog rules are pass/fail for campus hiring.
  const academics = preferences?.academics;
  const failed = academics
    ? checkEligibility(features.eligibility, academics).checks.filter((c) => c.status === 'FAIL' && c.key !== 'branch')
    : [];
  if (failed.length) total = Math.min(total, 40);

  const wantedTypes = preferences?.search?.companyTypes ?? [];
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

  if (scam.risk === 'LOW') total = Math.min(total, 50);

  const excludedReason =
    (scam.risk === 'HIGH' ? `Possible scam: ${scam.signals[0]}` : null) ??
    checkDealbreakers({
      preferences,
      jobTitle: job.title,
      companyName: job.companyName,
      jobDescription: features.lowerText.slice(job.title.length + 1, job.title.length + 701),
      unpaid: sal.unpaid,
      isInternship,
    }) ?? (loc.hardMismatch ? 'Outside your preferred cities' : null);

  const matchScore = excludedReason ? 0 : Math.max(0, Math.min(100, Math.round(total)));

  const thin = features.descriptionLength < 150;
  const confidence: MatchConfidence =
    thin || skills.requiredTotal === 0 ? 'LOW' : skills.requiredTotal >= 3 && features.descriptionLength >= 300 && role.known ? 'HIGH' : 'MEDIUM';

  const reasons: MatchReason[] = [];
  if (skills.matched.length) reasons.push({ tone: 'good', text: `Skills you have: ${skills.matched.slice(0, 5).join(', ')}` });
  const missingMust = skills.missing.slice(0, 3);
  if (missingMust.length) reasons.push({ tone: skills.mustHaveTotal && skills.mustHaveMatched / skills.mustHaveTotal < 0.5 ? 'bad' : 'warn', text: `Missing: ${missingMust.join(', ')}` });
  if (role.known) reasons.push({ tone: role.score >= 70 ? 'good' : role.score >= 45 ? 'warn' : 'bad', text: role.score >= 70 ? `Fits your target role (${role.note})` : role.score >= 45 ? `Only partly related to ${role.note}` : 'Different field from your target roles' });
  reasons.push({ tone: exp.score >= 80 ? 'good' : exp.score >= 55 ? 'warn' : 'bad', text: exp.note });
  reasons.push({ tone: loc.score >= 80 ? 'good' : loc.score >= 50 ? 'warn' : 'bad', text: loc.note });
  if (failed.length) reasons.push({ tone: 'bad', text: `Not eligible: ${failed.map((f) => f.label).join(', ')}` });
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
