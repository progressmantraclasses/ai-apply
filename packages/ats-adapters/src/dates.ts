/**
 * Date handling shared by the resume parser (API) and the form autofill (extension).
 * Resumes and forms write dates in many ways ("Jun 2023", "June, 2023", "06/2023", "2023-06", "Jun'23",
 * "Present", "till date"); these helpers read all of them and print one canonical form ("Jun 2023").
 */

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export interface DateParts {
  year?: number;
  /** 1-12 */
  month?: number;
  /** "Present", "Current", "Till date"... */
  present?: boolean;
}

export interface DateRange {
  start: DateParts;
  end: DateParts;
  /** The exact text that matched, so callers can strip it from the line. */
  matched: string;
}

const MONTH_WORD =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const PRESENT_WORD =
  '(?:present|currently|current|till\\s+date|to\\s+date|till\\s+now|until\\s+now|ongoing|now|today)';
const YEAR = '(?:19|20)\\d{2}';
const YEAR2 = "['’`]\\d{2}";

// One date token, in any of the supported shapes.
const DATE_TOKEN = [
  `${MONTH_WORD}\\.?,?\\s*(?:${YEAR}|${YEAR2})`, // Jun 2023, June, 2023, Jun'23
  `\\d{1,2}\\s*[/.\\-]\\s*${YEAR}`, // 06/2023, 6-2023
  `${YEAR}\\s*[/.\\-]\\s*\\d{1,2}(?!\\d)`, // 2023-06
  `${MONTH_WORD}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+${YEAR}`, // June 5, 2023
  YEAR, // 2023
  PRESENT_WORD,
].join('|');

const SEP = '\\s*(?:-|–|—|―|−|\\bto\\b|\\buntil\\b|\\btill\\b|\\bthrough\\b|\\bthru\\b)\\s*';
const LB = '(?<![A-Za-z0-9])';
const LA = '(?![A-Za-z0-9])';
const RANGE_RE = new RegExp(`${LB}(${DATE_TOKEN})${LA}${SEP}${LB}(${DATE_TOKEN})${LA}`, 'i');
const SINGLE_RE = new RegExp(`${LB}(${DATE_TOKEN})${LA}`, 'i');

function monthFromWord(word: string): number | undefined {
  const w = word.toLowerCase().slice(0, 3);
  const idx = MONTH_NAMES.findIndex((m) => m.toLowerCase().startsWith(w));
  return idx >= 0 ? idx + 1 : undefined;
}

function fullYear(y: string): number {
  if (y.length === 2) {
    const n = Number(y);
    return n >= 70 ? 1900 + n : 2000 + n;
  }
  return Number(y);
}

/** Reads one date such as "Jun 2023", "06/2023", "2023-06", "Jun'23", "2023" or "Present". */
export function parseFlexibleDate(raw: string | null | undefined): DateParts | null {
  const s = (raw || '').trim();
  if (!s) return null;
  if (new RegExp(`^${PRESENT_WORD}$`, 'i').test(s)) return { present: true };

  let m = s.match(new RegExp(`^(${MONTH_WORD})\\.?,?\\s*(${YEAR}|${YEAR2})$`, 'i'));
  if (m) return { month: monthFromWord(m[1]), year: fullYear(m[2].replace(/\D/g, '')) };

  m = s.match(new RegExp(`^(${MONTH_WORD})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+(${YEAR})$`, 'i'));
  if (m) return { month: monthFromWord(m[1]), year: Number(m[2]) };

  m = s.match(new RegExp(`^(\\d{1,2})\\s*[/.\\-]\\s*(${YEAR})$`));
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 12) return { month: Number(m[1]), year: Number(m[2]) };

  m = s.match(new RegExp(`^(${YEAR})\\s*[/.\\-]\\s*(\\d{1,2})(?:[/.\\-]\\d{1,2})?$`));
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) return { month: Number(m[2]), year: Number(m[1]) };

  // dd/mm/yyyy or mm/dd/yyyy full dates: month is ambiguous, so keep the year only unless unambiguous
  m = s.match(new RegExp(`^(\\d{1,2})[/.\\-](\\d{1,2})[/.\\-](${YEAR})$`));
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a > 12 && b <= 12) return { month: b, year: Number(m[3]) };
    if (b > 12 && a <= 12) return { month: a, year: Number(m[3]) };
    return { year: Number(m[3]) };
  }

  m = s.match(new RegExp(`^(${YEAR})$`));
  if (m) return { year: Number(m[1]) };

  // Last resort: a month word and/or a year somewhere inside ("Expected May 2025", "Graduated 2021")
  const year = s.match(new RegExp(`(${YEAR})`));
  const mon = s.match(new RegExp(`\\b(${MONTH_WORD})\\b`, 'i'));
  if (year || mon) return { month: mon ? monthFromWord(mon[1]) : undefined, year: year ? Number(year[1]) : undefined };
  return null;
}

// "Jul – Aug 2026", "April – Nov 2025": the start month has no year of its own, it shares the end year.
const SHARED_YEAR_RE = new RegExp(
  `${LB}(${MONTH_WORD})\\.?\\s*(?:-|–|—|―|−|\\bto\\b)\\s*(${MONTH_WORD})\\.?,?\\s*(${YEAR}|${YEAR2})${LA}`,
  'i',
);

/** Finds "<date> – <date>" anywhere in a line. */
export function findDateRange(text: string | null | undefined): DateRange | null {
  const shared = (text || '').match(SHARED_YEAR_RE);
  if (shared) {
    const startMonth = monthFromWord(shared[1]);
    const endMonth = monthFromWord(shared[2]);
    const endYear = fullYear(shared[3].replace(/\D/g, ''));
    if (startMonth && endMonth) {
      // "Nov – Feb 2026" started the year before.
      const startYear = startMonth > endMonth ? endYear - 1 : endYear;
      return {
        start: { month: startMonth, year: startYear },
        end: { month: endMonth, year: endYear },
        matched: shared[0],
      };
    }
  }
  const m = (text || '').match(RANGE_RE);
  if (!m) return null;
  const start = parseFlexibleDate(m[1]);
  const end = parseFlexibleDate(m[2]);
  if (!start || !end) return null;
  // "2021 - 2025" style is a range, but "Present - Present" or two bare month words without a year are noise.
  if (!start.year && !start.month) return null;
  if (!end.year && !end.month && !end.present) return null;
  return { start, end, matched: m[0] };
}

/** Finds one date such as "Graduation: May 2025" or "Expected 2026". */
export function findSingleDate(text: string | null | undefined): { date: DateParts; matched: string } | null {
  const m = (text || '').match(SINGLE_RE);
  if (!m) return null;
  const date = parseFlexibleDate(m[1]);
  if (!date || date.present || (!date.year && !date.month)) return null;
  return { date, matched: m[0] };
}

const ABBR = (month: number) => MONTH_NAMES[month - 1].slice(0, 3);

/** Canonical stored form: "Jun 2023", "2023" (month unknown) or "Present". */
export function formatDateParts(d: DateParts | null | undefined): string | null {
  if (!d) return null;
  if (d.present) return 'Present';
  if (!d.year) return null;
  return d.month ? `${ABBR(d.month)} ${d.year}` : String(d.year);
}

/** Month name ("June") of a stored date, if the month is known. */
export function monthName(raw: string | null | undefined): string | undefined {
  const p = parseFlexibleDate(raw);
  return p?.month ? MONTH_NAMES[p.month - 1] : undefined;
}

export function yearOf(raw: string | null | undefined): string | undefined {
  const p = parseFlexibleDate(raw);
  return p?.year ? String(p.year) : undefined;
}

/** True when the stored end date means "still here". */
export function isPresentDate(raw: string | null | undefined): boolean {
  return parseFlexibleDate(raw)?.present === true;
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Renders a stored date for one specific form control. `kind` says whether it is the start or the end (the end
 * of a `type=date` control uses the last day of the month). Returns undefined when the date cannot fill it.
 */
export function formatDateForControl(
  raw: string | null | undefined,
  kind: 'start' | 'end',
  control: { type?: string; placeholder?: string },
): string | undefined {
  const p = parseFlexibleDate(raw);
  if (!p || p.present || !p.year) return undefined;
  const type = (control.type || '').toLowerCase();
  const ph = (control.placeholder || '').toLowerCase().replace(/\s+/g, '');
  const month = p.month;
  const lastDay = month ? new Date(p.year, month, 0).getDate() : 1;
  const day = kind === 'end' ? lastDay : 1;

  if (type === 'month') return month ? `${p.year}-${pad(month)}` : undefined;
  if (type === 'date') return month ? `${p.year}-${pad(month)}-${pad(day)}` : undefined;
  if (/^(yyyy)$/.test(ph) || /^(yy|year)$/.test(ph)) return String(p.year);
  // Day-bearing and year-first shapes first: "dd/mm/yyyy" also contains the text "mm/yyyy".
  if (/mm\/dd\/yyyy/.test(ph)) return month ? `${pad(month)}/${pad(day)}/${p.year}` : undefined;
  if (/dd\/mm\/yyyy/.test(ph)) return month ? `${pad(day)}/${pad(month)}/${p.year}` : undefined;
  if (/dd-mm-yyyy/.test(ph)) return month ? `${pad(day)}-${pad(month)}-${p.year}` : undefined;
  if (/yyyy-mm-dd/.test(ph)) return month ? `${p.year}-${pad(month)}-${pad(day)}` : undefined;
  if (/yyyy[-/]mm/.test(ph)) return month ? `${p.year}${ph.includes('/') ? '/' : '-'}${pad(month)}` : undefined;
  if (/mmm\s*yyyy|month\s*yyyy|monthyyyy/.test(ph)) return month ? `${ABBR(month)} ${p.year}` : undefined;
  if (/mm[/.-]yyyy/.test(ph)) {
    return month ? `${pad(month)}${ph.includes('-') ? '-' : ph.includes('.') ? '.' : '/'}${p.year}` : undefined;
  }
  // No hint: MM/YYYY is the most common free-text shape, and year-only dates stay year-only.
  return month ? `${pad(month)}/${p.year}` : String(p.year);
}

/** Every spelling a month can have in a dropdown: "June", "Jun", "6", "06". */
export function monthCandidates(monthLabel: string): string[] {
  const p = parseFlexibleDate(monthLabel);
  if (!p?.month) return [];
  const full = MONTH_NAMES[p.month - 1];
  return [full, full.slice(0, 3), String(p.month), pad(p.month)];
}

/** Local calendar date as YYYY-MM-DD. */
export const toIsoDate = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Renders a full saved date (YYYY-MM-DD) in the shape a control expects. Undefined when a date control cannot take it. */
export function formatFullDate(raw: string | null | undefined, control: { type?: string; placeholder?: string }): string | undefined {
  const m = (raw || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return control.type === 'date' ? undefined : raw?.trim() || undefined;
  const [, y, mo, d] = m;
  if (control.type === 'date') return `${y}-${mo}-${d}`;
  const ph = (control.placeholder || '').toLowerCase().replace(/\s+/g, '');
  const shape = ph.match(/(dd|mm|yyyy)([/.-])(dd|mm)([/.-])(yyyy|dd)/);
  if (!shape) return `${y}-${mo}-${d}`;
  const part = (k: string) => (k === 'dd' ? d : k === 'mm' ? mo : y);
  return [part(shape[1]), part(shape[3]), part(shape[5])].join(shape[2]);
}
