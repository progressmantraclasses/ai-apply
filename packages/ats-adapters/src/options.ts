/**
 * Matches a known value to one of a dropdown / radio group's options without a model. Shared by the API and the
 * page filler, so the same value always lands on the same option. Returns null instead of guessing.
 */

const NO_WORD = /\b(no|not|never|none|non|don'?t|do not|without)\b/i;

/** Picks the option that starts with Yes or No (handles "Yes, I will require sponsorship"). */
export function pickYesNo(options: string[], yes: boolean): string | null {
  const want = yes ? /^\s*(yes|y|true)\b/i : /^\s*(no|n|false)\b/i;
  return options.find((o) => want.test(o)) ?? null;
}

export const isYesNoOptions = (options?: string[]): boolean =>
  Boolean(options && options.length >= 2 && options.length <= 5 && pickYesNo(options, true) && pickYesNo(options, false));

/** Names that mean the same thing. The first entry is the canonical one. */
const COUNTRIES: string[][] = [
  ['india', 'ind', 'in', 'bharat', 'republic of india'],
  ['united states', 'usa', 'us', 'u.s.', 'u.s.a.', 'united states of america', 'america'],
  ['united kingdom', 'uk', 'u.k.', 'gb', 'gbr', 'great britain', 'england'],
  ['united arab emirates', 'uae', 'u.a.e.', 'ae', 'are'],
  ['canada', 'can', 'ca'],
  ['germany', 'deu', 'de', 'deutschland'],
  ['australia', 'aus', 'au'],
  ['singapore', 'sgp', 'sg'],
  ['netherlands', 'nld', 'nl', 'the netherlands', 'holland'],
  ['ireland', 'irl', 'ie'],
  ['france', 'fra', 'fr'],
  ['japan', 'jpn', 'jp'],
  ['european union', 'eu', 'europe'],
];
const DIAL_BY_COUNTRY: Record<string, string> = {
  india: '+91', 'united states': '+1', canada: '+1', 'united kingdom': '+44', 'united arab emirates': '+971', germany: '+49',
  australia: '+61', singapore: '+65', netherlands: '+31', ireland: '+353', france: '+33', japan: '+81',
};
const CITIES: string[][] = [
  ['bengaluru', 'bangalore'],
  ['mumbai', 'bombay'],
  ['chennai', 'madras'],
  ['kolkata', 'calcutta'],
  ['gurugram', 'gurgaon'],
  ['pune', 'poona'],
  ['thiruvananthapuram', 'trivandrum'],
  ['kochi', 'cochin'],
  ['mysuru', 'mysore'],
  ['delhi', 'new delhi'],
  ['vadodara', 'baroda'],
  ['prayagraj', 'allahabad'],
];
const GENDERS: string[][] = [
  ['male', 'man', 'm'],
  ['female', 'woman', 'f'],
];
const FIELDS_OF_STUDY: RegExp[] = [
  /\bcomputer\s*(science|sc\b|engineering|applications?)|^c\.?s\.?e?\.?$|\bcse\b/i,
  /\binformation\s*technology\b|^i\.?t\.?$/i,
  /\belectronics?\s*(and|&)?\s*(tele)?communications?|^ece$|^e\s*&\s*tc$|^extc$/i,
  /\belectrical\s*(and|&)?\s*electronics?|^eee$/i,
  /\bmechanical\b|^mech$/i,
  /\bcivil\b/i,
];

const clean = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/[^a-z0-9+#.%&' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const aliasGroup = (groups: string[][], value: string): string[] | undefined => groups.find((g) => g.includes(value));

/** Canonical lower-case country name, or undefined when the text is not a country we know the aliases of. */
export function canonicalCountry(value?: string | null): string | undefined {
  const v = clean(value || '');
  return v ? (aliasGroup(COUNTRIES, v)?.[0] ?? v) : undefined;
}

/** Countries named in a question such as "Are you authorized to work in the US?". */
export function countryInText(text: string): string | undefined {
  if (/\bunited states\b|\bU\.?S\.?A?\b/.test(text) || /\b(in|within)\s+(the\s+)?(u\.?s\.?a?|united states|america)\b/i.test(text)) return 'united states';
  const low = ` ${clean(text)} `;
  for (const group of COUNTRIES) {
    if (group[0] === 'united states') continue;
    if (group.some((name) => (name.length > 3 || /^(uk|uae|eu)$/.test(name)) && low.includes(` ${name} `))) return group[0];
  }
  return undefined;
}

const TWO_DIGIT_CODES = /^(2[07]|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58])/;

/** "+917065273202" -> { dial: '+91', national: '7065273202' }. Country codes are 1 to 3 digits long. */
export function splitPhone(phone?: string | null): { dial?: string; national: string } {
  const raw = (phone || '').trim();
  if (!raw.startsWith('+')) return { national: raw };
  const digits = raw.replace(/\D/g, '');
  const spaced = raw.match(/^\+(\d{1,3})[\s-]/)?.[1];
  const code = spaced ?? (/^[17]/.test(digits) ? digits[0] : TWO_DIGIT_CODES.test(digits) ? digits.slice(0, 2) : digits.slice(0, 3));
  return { dial: `+${code}`, national: digits.slice(code.length) };
}

export const dialCodeOf = (country?: string | null): string | undefined => DIAL_BY_COUNTRY[canonicalCountry(country) ?? ''];

export function parseNoticeDays(raw: string): number | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (/\b(immediate|immediately|now|asap|available\s+now|zero)\b/.test(s)) return 0;
  const monthMatch = s.match(/(\d+(?:\.\d+)?)\s*(?:months?|mos?)\b/);
  if (monthMatch) return Number(monthMatch[1]) * 30;
  const weekMatch = s.match(/(\d+(?:\.\d+)?)\s*(?:weeks?|wks?)\b/);
  if (weekMatch) return Number(weekMatch[1]) * 7;
  const dayMatch = s.match(/(\d+(?:\.\d+)?)\s*(?:days?|d\b)/);
  if (dayMatch) return Number(dayMatch[1]);
  return null;
}

function optionMatchesNumber(option: string, n: number, unitScale: 'raw' | 'days' = 'raw'): boolean {
  const s = option
    .replace(/,/g, '')
    .trim()
    .toLowerCase()
    .replace(/(\d)\s*(?:l|lakhs?|lacs?)\b/g, '$1 lpa');
  if (!s) return false;
  const scale = (v: number, ctx: string): number => {
    if (unitScale !== 'days') return v;
    if (/\b(months?|mos?)\b/.test(ctx)) return v * 30;
    if (/\b(weeks?|wks?)\b/.test(ctx)) return v * 7;
    return v;
  };
  // Range: "0-1", "0 to 1", "2–4 years", "15 - 30 days", "8.0 - 9.0"
  const range = s.match(/(\d+(?:\.\d+)?)\s*(%|months?|mos?|weeks?|wks?|days?|years?|yrs?|lpa)?\s*(?:-|–|—|\bto\b)\s*(\d+(?:\.\d+)?)\s*(%|months?|mos?|weeks?|wks?|days?|years?|yrs?|lpa)?/i);
  if (range) {
    const rightUnit = range[4] || s;
    const leftUnit = range[2] || rightUnit;
    const lo = scale(Number(range[1]), leftUnit);
    const hi = scale(Number(range[3]), rightUnit);
    if (Number.isFinite(lo) && Number.isFinite(hi)) return n >= lo && n <= hi;
  }
  // Upper bound: "< 1", "<= 15 days", "less than 1 year", "below 6.0", "under 2", "15 days or less", "up to 15 days"
  const upper = s.match(/(?:<=?|less\s+than|below|under|up\s*to)\s*(\d+(?:\.\d+)?)\s*(months?|mos?|weeks?|wks?|days?|years?|yrs?|%|lpa)?/i);
  if (upper) {
    const bound = scale(Number(upper[1]), upper[2] || s);
    return /^<(?!=)|less\s+than|below|under/i.test(upper[0]) ? n < bound : n <= bound;
  }
  const orLess = s.match(/(\d+(?:\.\d+)?)\s*(months?|mos?|weeks?|wks?|days?|years?|yrs?)?\s*or\s*(?:less|fewer|under)/i);
  if (orLess) return n <= scale(Number(orLess[1]), orLess[2] || s);

  // Lower bound: "5+", ">= 7.5", "> 7", "above 7", "more than 3", "at least 2"
  const lower = s.match(/(?:>=?|above|more\s+than|over|at\s+least)\s*(\d+(?:\.\d+)?)\s*(months?|mos?|weeks?|wks?|days?|years?|yrs?|%|lpa)?/i);
  if (lower) {
    const bound = scale(Number(lower[1]), lower[2] || s);
    return /^>(?!=)|above|more\s+than|over/i.test(lower[0]) ? n > bound : n >= bound;
  }
  const plus = s.match(/(\d+(?:\.\d+)?)\s*(months?|mos?|weeks?|wks?|days?|years?|yrs?|%|lpa)?\s*(?:\+|and\s+above|or\s+more)/i);
  if (plus) return n >= scale(Number(plus[1]), plus[2] || s);

  // Exact single value with matching unit or percent (e.g. "92%" matches 92, "1 month" matches 30 days)
  const exact = s.match(/^\s*(\d+(?:\.\d+)?)\s*(%|months?|mos?|weeks?|wks?|days?|years?|yrs?|lpa)?\s*$/i);
  if (exact) {
    const target = scale(Number(exact[1]), exact[2] || '');
    return Math.abs(n - target) < 1e-6;
  }
  return false;
}

const DEGREE_EQUIV: Array<[RegExp, RegExp]> = [
  [/^(b\.?\s*tech|b\.?\s*e\.?|bachelor of technology|bachelor of engineering)\b/i, /\b(b\.?\s*tech|b\.?\s*e\.?|bachelor of technology|bachelor of engineering)\b/i],
  [/^(m\.?\s*tech|m\.?\s*e\.?|master of technology|master of engineering)\b/i, /\b(m\.?\s*tech|m\.?\s*e\.?|master of technology|master of engineering)\b/i],
  [/^(mca|master of computer applications?)\b/i, /\b(mca|master of computer applications?)\b/i],
  [/^(bca|bachelor of computer applications?)\b/i, /\b(bca|bachelor of computer applications?)\b/i],
  [/^(b\.?\s*sc|bachelor of science)\b/i, /\b(b\.?\s*sc|bachelor of science)\b/i],
  [/^(m\.?\s*sc|master of science)\b/i, /\b(m\.?\s*sc|master of science)\b/i],
  [/^(mba|master of business administration)\b/i, /\b(mba|master of business administration)\b/i],
];
// A generic "Bachelor's Degree" / "Graduate" option is right for any bachelor's degree; "Bachelor of Arts" is not.
const DEGREE_LEVELS: Array<[RegExp, RegExp[]]> = [
  [/^(b\.?\s?(tech|e|sc|com|a|arch|des|pharm|ed)\b|b\.?b\.?a|b\.?c\.?a|bachelor)/i, [/\bbachelor(?!\w*\s+of\b)/i, /\bunder\s?-?graduat|\bUG\b/, /^\s*graduat(e|ion)\b/i]],
  [/^(m\.?\s?(tech|e|sc|com|a|arch|des|pharm|ed)\b|m\.?b\.?a|m\.?c\.?a|master)/i, [/\bmaster(?!\w*\s+of\b)/i, /\bpost\s?-?graduat|\bPG\b/i]],
  [/^(ph\.?\s?d|doctor)/i, [/\bph\.?\s?d|\bdoctor/i]],
];

/**
 * Validates a value chosen for a field with options: exact, case-insensitive, or a safe equivalent (notice period,
 * number bands, degrees, countries, cities, dialling codes, one unambiguous option that contains it); else null.
 */
export function validateOption(value: string | null | undefined, options?: string[]): string | null {
  if (value == null || value === '') return null;
  if (!options?.length) return value;
  const exact = options.find((o) => o === value);
  if (exact) return exact;
  const norm = String(value).trim().toLowerCase();
  const ci = options.find((o) => o.trim().toLowerCase() === norm);
  if (ci) return ci;
  const cleaned = clean(norm);
  if (!cleaned) return null;
  const same = options.find((o) => clean(o) === cleaned);
  if (same) return same;

  if (/^(yes|no)$/.test(norm)) return pickYesNo(options, norm === 'yes');

  // Dialling codes: "+91" is "India (+91)" but never "+971" or "+9".
  const dial = norm.match(/^\+?(\d{1,3})$/);
  if (dial && (norm.startsWith('+') || options.some((o) => /\+\d/.test(o)))) {
    const re = new RegExp(`(?:^|\\D)${dial[1]}(?!\\d)`);
    return options.find((o) => /\+\d/.test(o) && re.test(o)) ?? options.find((o) => o.trim() === dial[1]) ?? null;
  }

  // Notice period equivalence ("Immediate", "0 days", "30 days" <-> "1 month" / "15-30 days" / "0-15 days").
  const noticeDays = parseNoticeDays(norm);
  const looksLikeNoticeList = options.some((o) => /\b(immediate|immediately|day|days|week|weeks|month|months|serving)\b/i.test(o));
  if (noticeDays != null && looksLikeNoticeList) {
    if (noticeDays === 0) {
      const imm = options.find((o) => /\b(immediate|immediately|available\s+now|zero\s+days?|0\s*days?)\b/i.test(o));
      if (imm) return imm;
    }
    const dayHit = options.find((o) => optionMatchesNumber(o, noticeDays, 'days'));
    if (dayHit) return dayHit;
  }

  // Degree equivalence ("B.Tech" <-> "B.Tech / B.E." / "Bachelor of Technology").
  for (const [valRe, optRe] of DEGREE_EQUIV) {
    if (valRe.test(norm)) {
      const degHit = options.find((o) => optRe.test(o));
      if (degHit) return degHit;
    }
  }

  for (const [valRe, optRes] of DEGREE_LEVELS) {
    if (!valRe.test(norm)) continue;
    for (const re of optRes) {
      const hit = options.find((o) => re.test(o) && !(/graduat/i.test(re.source) && !/post/i.test(re.source) && /post/i.test(o)));
      if (hit) return hit;
    }
  }

  // Plain numeric or "<n> years" / "<n> LPA" matching against bands ("0" -> "Fresher" / "0-1 years", "8.5" -> "7.5 - 9.0", "92" -> "90%+").
  const isFresherWord = /\b(fresher|entry[- ]level|no\s+experience)\b/i.test(norm);
  const numMatch = isFresherWord ? ['0', '0'] : norm.match(/^(\d+(?:\.\d+)?)(?:\s*(?:years?|yrs?|%|lpa|lakhs?|lacs?))?$/i);
  if (numMatch) {
    const n = Number(numMatch[1]);
    if (Number.isFinite(n)) {
      const looksLikeExpList = options.some((o) => /\b(fresher|entry[- ]level|year|years|yr|yrs|exp|experience)\b/i.test(o));
      if (n === 0 && (looksLikeExpList || isFresherWord)) {
        const fresh = options.find((o) => /\b(fresher|entry[- ]level|no\s+experience|less\s+than\s*1|under\s*1|<\s*1)\b/i.test(o));
        if (fresh) return fresh;
      }
      if (!looksLikeNoticeList) {
        const rangeHit = options.find((o) => optionMatchesNumber(o, n, 'raw'));
        if (rangeHit) return rangeHit;
      }
    }
  }

  for (const groups of [COUNTRIES, CITIES, GENDERS]) {
    const group = aliasGroup(groups, cleaned);
    const hit = group && options.find((o) => group.includes(clean(o)));
    if (hit) return hit;
  }
  for (const re of FIELDS_OF_STUDY) {
    if (!re.test(norm)) continue;
    const hit = options.find((o) => re.test(o.trim()));
    if (hit) return hit;
  }

  // One option that contains the value as whole words, or the other way round. Two candidates means we do not know.
  if (cleaned.length >= 3 && !numMatch) {
    const contains = options.filter((o) => {
      const c = clean(o);
      if (c.length < 3 || NO_WORD.test(o) !== NO_WORD.test(value)) return false;
      return ` ${c} `.includes(` ${cleaned} `) || ` ${cleaned} `.includes(` ${c} `);
    });
    if (contains.length === 1) return contains[0];
  }

  return null;
}
