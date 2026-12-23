import { Injectable, Logger } from '@nestjs/common';
import type { ParsedResumeData } from '@applypilot/shared-types';
import * as mammoth from 'mammoth';
import pdfParse from 'pdf-parse';
import { pageToText } from './pdf-layout';
import { extractSkills } from '../ai/quality/skills';
import { findDateRange, findSingleDate, formatDateParts } from '@applypilot/ats-adapters';

const KNOWN_SKILLS = [
  'TypeScript',
  'JavaScript',
  'Python',
  'Java',
  'Go',
  'Rust',
  'C++',
  'C#',
  'Dart',
  'Flutter',
  'React Native',
  'React',
  'Next.js',
  'Vue',
  'Angular',
  'Node.js',
  'NestJS',
  'Express',
  'FastAPI',
  'Django',
  'Spring Boot',
  'PostgreSQL',
  'MySQL',
  'MongoDB',
  'Redis',
  'Firebase',
  'Supabase',
  'GraphQL',
  'REST',
  'Docker',
  'Kubernetes',
  'Terraform',
  'AWS',
  'GCP',
  'Azure',
  'CI/CD',
  'GitHub Actions',
  'Prisma',
  'Tailwind CSS',
  'PyTorch',
  'TensorFlow',
  'LangChain',
  'OpenAI',
  'Playwright',
  'Jest',
  'Kafka',
  'BullMQ',
  'Git',
  'Linux',
];

const SECTION_HEADERS = [
  'experience',
  'work experience',
  'professional experience',
  'relevant experience',
  'internship experience',
  'work history',
  'employment',
  'employment history',
  'internships',
  'internship',
  'education',
  'educational qualifications',
  'academic qualifications',
  'academic',
  'projects',
  'academic projects',
  'personal projects',
  'key projects',
  'skills',
  'technical skills',
  'certifications',
  'achievements',
  'accomplishments',
  'awards and achievements',
  'honors and awards',
  'licenses and certifications',
  'certificates',
  'core competencies',
  'key skills',
  'profile summary',
  'summary',
  'who am i',
  'about me',
  'objective',
  'career objective',
  'products',
  'technologies',
  'open source',
  'professional summary',
  'positions of responsibility',
  'extracurricular activities',
  'awards',
  'publications',
  'languages',
  'interests',
  'declaration',
];

function isSectionHeader(line: string): string | null {
  if (/^[•●▪■◦·∙*]/.test(line)) return null;
  const clean = line.replace(/&/g, ' and ').replace(/[:\-_|]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (clean.length > 35) return null;
  for (const h of SECTION_HEADERS) {
    if (clean === h || clean.startsWith(h + ' ')) return h;
  }
  return null;
}

/** "Skills: Excel, Tally" or "Languages: Hindi, English": the content sits on the heading line itself. */
function inlineSection(line: string): { header: string; rest: string } | null {
  const m = line.match(/^([A-Za-z &]{4,35}):\s*(\S.*)$/);
  const header = m ? isSectionHeader(m[1]) : null;
  return m && header ? { header, rest: m[2] } : null;
}

const BULLET_RE = /^[•●▪■◦·∙*\-–—>]\s*/;
const isBullet = (line: string) => BULLET_RE.test(line);
const ROLE_RE =
  /\b(engineer|developer|intern(?:ship)?|trainee|architect|manager|lead|consultant|analyst|associate|executive|specialist|researcher|scientist|designer|administrator|coordinator|director|founder|co-?founder|freelanc\w*|apprentice|fellow|sde|swe|programmer|tester|qa|officer|assistant|head|owner|member of technical staff|volunteer)\b/i;
const INSTITUTION_RE = /\b(university|institute|college|school|academy|iit|nit|iiit|vidyalaya|polytechnic)\b/i;
const PLACES = String.raw`remote|hybrid|on-?site|india|usa|u.s.a|uk|united states|united kingdom|canada|germany|singapore|dubai|delhi|new delhi|noida|gurgaon|gurugram|bangalore|bengaluru|mumbai|hyderabad|pune|chennai|kolkata|ahmedabad|jaipur|chandigarh|indore|london|new york|san francisco|seattle|austin|toronto|karnataka|maharashtra|telangana|haryana|uttar pradesh|tamil nadu`;
const LOCATION_ONLY_RE = new RegExp(String.raw`^(?:[A-Za-z .]+,\s*)?(?:${PLACES})\b[A-Za-z ,.]*$`, "i");
const TRAILING_LOCATION_RE = new RegExp(String.raw`,\s*(?:${PLACES})\b.*$`, "i");

/**
 * PDF text often glues the date to the previous word: "Superkalam (YC S23)Jul – Aug 2026", "Pvt LtdNov 2025",
 * "Delhi2023 – 2027". Put the space back so the company name and the date are read separately.
 */
function unglueDates(line: string): string {
  return line
    .replace(/([a-z)\]])((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s*(?:['’]?\d{2,4}|[–—-]))/g, '$1 $2')
    .replace(/([A-Za-z)])((?:19|20)\d{2}\s*[–—-]\s*(?:(?:19|20)\d{2}|present|current|[A-Z][a-z]{2}))/gi, '$1 $2');
}

/** A lone bullet on its own line belongs to the text on the next line. */
function mergeLoneBullets(lines: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (/^[•●▪■◦·∙*]$/.test(lines[i]) && i + 1 < lines.length) {
      out.push(`• ${lines[i + 1]}`);
      i += 1;
    } else {
      out.push(lines[i]);
    }
  }
  return out;
}

/** Removes a matched date range and the separators it leaves behind. */
function stripDates(line: string, matched?: string): string {
  // Drop brackets only when they wrap the date itself: "(Jun 2022 - Sep 2022)". Other brackets stay.
  const wrapped = matched ? new RegExp(`[(\\[]\\s*${matched.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[)\\]]`) : null;
  const base = matched ? (wrapped && wrapped.test(line) ? line.replace(wrapped, ' ') : line.replace(matched, ' ')) : line;
  return base
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s|•–—\-,:]+|[\s|•–—\-,:]+$/g, '')
    .trim();
}

function splitHeaderPieces(text: string): string[] {
  return text
    .split(/\s*(?:@|\bat\b|\||—|–|\s-\s|\s•\s)\s*/i)
    .map((p) => p.replace(TRAILING_LOCATION_RE, '').trim())
    .filter(Boolean);
}


const firstToken = (s: string): string =>
  (s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).find((w) => w.length >= 3 && !/^(the|and|for)$/.test(w)) ?? '');

const lineCount = (s?: string | null): number => (s ?? '').split('\n').filter((l) => l.trim()).length;

/**
 * Combines the LLM's reading of a resume with the rule-based parse. The LLM is trusted for structure (company,
 * role, dates, descriptions, projects) but every entry must be traceable to the resume text, so an invented
 * company or school is dropped. Anything the LLM left empty (a date, a description) is taken from the rules parse.
 */
export function mergeAiResume(
  rules: ParsedResumeData,
  ai: Partial<ParsedResumeData> | null | undefined,
  text: string,
): ParsedResumeData {
  if (!ai || (!ai.experiences?.length && !ai.educations?.length && !ai.projects?.length)) {
    return { ...rules, parsedBy: 'rules' };
  }
  const hay = text.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ');
  const inText = (s: string) => {
    const t = firstToken(s);
    return !t || hay.includes(t);
  };
  const sameOrg = (a: string, b: string) => {
    const x = firstToken(a);
    return Boolean(x) && x === firstToken(b);
  };

  const experiences = (ai.experiences ?? [])
    .filter((e) => inText(e.company) && inText(e.designation))
    .map((e) => {
      // Company first: two jobs can both be "Software Engineer", and the title alone would take the wrong dates.
      const r =
        rules.experiences.find((x) => sameOrg(x.company, e.company) && sameOrg(x.designation, e.designation)) ??
        rules.experiences.find((x) => sameOrg(x.company, e.company)) ??
        rules.experiences.find((x) => x.company === 'Company' && sameOrg(x.designation, e.designation));
      const noDates = !e.startDate && !e.endDate;
      return {
        ...e,
        startDate: noDates ? r?.startDate ?? null : e.startDate,
        endDate: noDates ? r?.endDate ?? null : e.endDate,
        isCurrent: noDates ? Boolean(r?.isCurrent) : e.isCurrent,
        // The rule parser copies bullets word for word; use it when the model shortened this job.
        description: (lineCount(r?.description) > lineCount(e.description) && (r?.description?.length ?? 0) > (e.description?.length ?? 0) * 1.3 ? r?.description : e.description) || r?.description || null,
      };
    });

  const educations = (ai.educations ?? [])
    .filter((e) => inText(e.institution))
    .map((e) => {
      const r = rules.educations.find((x) => sameOrg(x.institution, e.institution));
      return { ...e, startDate: e.startDate ?? r?.startDate ?? null, endDate: e.endDate ?? r?.endDate ?? null };
    });

  const projects = (ai.projects ?? []).filter((p) => inText(p.title));
  const skills = Array.from(new Map([...rules.skills, ...(ai.skills ?? [])].map((s) => [s.toLowerCase(), s])).values()).slice(0, 80);

  // A summary, award or certificate must be in the resume text too.
  const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length >= 4);
  const traceable = (s: string) => {
    const w = words(s);
    return !w.length || w.filter((x) => hay.includes(x)).length / w.length >= 0.8;
  };
  const summary = ai.summary && traceable(ai.summary) ? ai.summary : rules.summary;
  const certifications = (ai.certifications ?? []).filter(traceable);
  const achievements = (ai.achievements ?? []).filter(traceable);

  const finalExperiences = experiences.length ? experiences : rules.experiences;
  return {
    ...rules,
    fullName: rules.fullName ?? ai.fullName,
    email: rules.email ?? ai.email,
    phone: rules.phone ?? ai.phone,
    location: rules.location ?? ai.location,
    currentDesignation: finalExperiences[0]?.designation ?? rules.currentDesignation,
    summary,
    skills,
    ...(certifications.length ? { certifications } : {}),
    ...(achievements.length ? { achievements } : {}),
    experiences: finalExperiences,
    educations: educations.length ? educations : rules.educations,
    projects: projects.length ? projects : rules.projects,
    parsedBy: experiences.length || educations.length ? 'ai' : 'rules',
  };
}

function htmlToText(html: string): string {
  return html
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<br\s*\/?>|<\/(?:p|li|h\d|tr|td|th|ul|ol|table)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/•\s*\n+/g, '• ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** A new job / project starts here: a date shows up within the next lines before any bullet does. */
function startsEntry(lines: string[], i: number): boolean {
  for (let k = i; k < Math.min(lines.length, i + 3); k += 1) {
    if (isBullet(lines[k]) || lines[k].length > 140) return false;
    if (findDateRange(lines[k])) return true;
  }
  return ROLE_RE.test(lines[i]) && lines[i].length < 80 && /^[A-Z]/.test(lines[i]) && /\s(?:at|@|\||–|—|-)\s/.test(lines[i]) && !/[.;,]$/.test(lines[i]);
}

const VERB_RE = /^(?:[A-Z][a-z]+(?:ed|ised|ized)|Built|Led|Wrote|Made|Ran|Grew|Cut|Drove|Taught|Sold|Won)\b/;

/** Reads the bullets that start at `from`, joining bullets the PDF wrapped over several lines. */
function readBullets(lines: string[], from: number, plain: boolean): { bullets: string[]; next: number } {
  const bullets: string[] = [];
  let j = from;
  for (; j < lines.length; j += 1) {
    const line = lines[j];
    if (isBullet(line)) {
      bullets.push(line.replace(BULLET_RE, ''));
      continue;
    }
    if (startsEntry(lines, j)) break;
    const prev = bullets[bullets.length - 1];
    if (prev && (/^[a-z(&%\d]/.test(line) || /[,&-]$|\b(?:and|the|with|for|to|of|in|by|a)$/i.test(prev) || (prev.length >= 60 && !/[.!?]$/.test(prev) && !VERB_RE.test(line)))) {
      bullets[bullets.length - 1] = /[a-z]-$/.test(prev) && /^[a-z]/.test(line) ? `${prev.slice(0, -1)}${line}` : `${prev} ${line}`;
    } else if (VERB_RE.test(line) && line.length >= 20) bullets.push(line);
    else if (plain && !prev && line.length >= 40) bullets.push(line);
    else break;
  }
  return { bullets: bullets.map((b) => b.trim()).filter(Boolean).slice(0, 14), next: j };
}

@Injectable()
export class ResumeParserService {
  private readonly logger = new Logger(ResumeParserService.name);

  async extractText(buffer: Buffer, fileType: string): Promise<string> {
    const normalized = fileType.toLowerCase();
    try {
      if (normalized.includes('pdf')) {
        // A plain Uint8Array, not a Buffer: with a Buffer this pdf.js version fails at random with "bad XRef entry".
        const own = new Uint8Array(buffer);
        const parsed = await pdfParse(own as Buffer, { pagerender: pageToText as never });
        return (parsed.text || '').trim();
      }
      if (normalized.includes('wordprocessingml') || normalized.endsWith('docx') || normalized === 'docx') {
        // Raw text loses list markers, and with them where one bullet ends and the next begins.
        const result = await mammoth.convertToHtml({ buffer }, { convertImage: mammoth.images.imgElement(async () => ({ src: '' })) });
        return htmlToText(result.value || '');
      }
    } catch (err) {
      this.logger.warn(`Resume binary extraction fallback triggered: ${err instanceof Error ? err.message : String(err)}`);
    }
    return buffer.toString('utf8').replace(/[^\x20-\x7E\r\n\t]/g, ' ').trim();
  }

  parseStructuredText(rawText: string): ParsedResumeData {
    const text = rawText || '';
    const lines = mergeLoneBullets(
      text
        .split(/\r?\n/)
        .map((l) => unglueDates(l.trim()))
        .filter(Boolean),
    );

    const emailMatch = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    const phoneMatch = text.match(/(\+?\d{1,3}[-.\s]?)?\(?\d{3,5}\)?[-.\s]?\d{3,5}[-.\s]?\d{3,5}/);
    const linkedinMatch = text.match(/https?:\/\/(?:www\.)?linkedin\.com\/in\/[a-zA-Z0-9_.-]+/i);
    const githubMatch = text.match(/https?:\/\/(?:www\.)?github\.com\/[a-zA-Z0-9_.-]+/i);
    const allUrls = text.match(/https?:\/\/[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?:\/[^\s,)]*)?/gi) ?? [];
    const portfolioUrl = allUrls.find(
      (u) => !u.toLowerCase().includes('linkedin.com') && !u.toLowerCase().includes('github.com'),
    );
    const yearsMatch = text.match(/(\d+(?:\.\d+)?)\+?\s+years?\s+of\s+experience/i);

    const lower = text.toLowerCase();
    const knownSkills = KNOWN_SKILLS.filter((skill) => {
      const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').toLowerCase();
      return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i').test(lower);
    });

    const fullName =
      lines[0] && lines[0].length <= 60 && !lines[0].includes('@') && !lines[0].startsWith('http')
        ? lines[0]
        : undefined;

    // Group lines by detected sections
    const sections: Record<string, string[]> = { header: [] };
    let currentSection = 'header';
    for (const full of lines) {
      const inline = inlineSection(full);
      const header = inline?.header ?? isSectionHeader(full);
      const line = inline?.rest ?? full;
      if (header) {
        if (header.includes('project') || header === 'products') {
          currentSection = 'projects';
        } else if (header.includes('experience') || header.includes('employment') || header.includes('internship') || header.includes('work history')) {
          currentSection = 'experience';
        } else if (header.includes('education') || header.includes('academic') || header.includes('qualification')) {
          currentSection = 'education';
        } else if (header.includes('certif')) {
          currentSection = 'certifications';
        } else if (/achievement|award|accomplishment|responsibility|publication/.test(header)) {
          currentSection = 'achievements';
        } else if (header.includes('skill') || header === 'technologies' || header === 'core competencies') {
          currentSection = 'skills';
        } else if (/summary|objective|about me|who am i/.test(header)) {
          currentSection = 'summary';
        } else {
          currentSection = header;
        }
        sections[currentSection] = sections[currentSection] || [];
        if (inline) sections[currentSection].push(line);
      } else {
        sections[currentSection] = sections[currentSection] || [];
        sections[currentSection].push(line);
      }
    }

    // Skills as the candidate lists them (any field of work), plus known names found anywhere in the text.
    const listed = (sections['skills'] ?? [])
      .flatMap((l) => l.replace(BULLET_RE, '').replace(/^[A-Za-z &/]{3,30}:\s*/, '').split(/[,;|•·]/))
      .map((x) => x.replace(/^[\s-]+|[\s.]+$/g, '').trim())
      .filter((x) => x.length >= 1 && x.length <= 40 && x.split(' ').length <= 5 && !/@|https?:/.test(x));
    const skillMap = new Map<string, string>();
    for (const x of [...knownSkills, ...listed, ...(sections['skills'] ? extractSkills(sections['skills'].join('\n')) : [])]) {
      if (!skillMap.has(x.toLowerCase())) skillMap.set(x.toLowerCase(), x);
    }
    const skills = [...skillMap.values()].slice(0, 80);

    const itemsOf = (name: string) => {
      const out: string[] = [];
      for (const l of sections[name] ?? []) {
        if (!isBullet(l) && out.length && /^[a-z(&]/.test(l)) out[out.length - 1] += ` ${l}`;
        else out.push(l.replace(BULLET_RE, '').trim());
      }
      return out.filter((x) => x.length >= 4 && x.length <= 300).slice(0, 10);
    };
    const certifications = itemsOf('certifications');
    const achievements = itemsOf('achievements');
    const intro = (sections['summary'] ?? []).map((l) => l.replace(BULLET_RE, '')).join(' ').trim();
    const headerProse = sections['header'].slice(1).filter((l) => l.length >= 60 && !/@|https?:|\+?\d[\d\s-]{8,}/.test(l));
    const summary = (intro || headerProse.join(' ')).slice(0, 1200).replace(/\s+\S*$/, (m, at: number) => (at + m.length >= 1200 ? '' : m)) || undefined;

    const educations: ParsedResumeData['educations'] = [];
    const eduLines = sections['education'] ?? [];
    for (let i = 0; i < eduLines.length; i++) {
      const line = eduLines[i];
      if (!INSTITUTION_RE.test(line) || isBullet(line)) continue;
      // The degree and the dates may sit on the lines right below the institution name.
      const block = [line];
      for (let k = i + 1; k < eduLines.length && block.length < 4; k++) {
        if (INSTITUTION_RE.test(eduLines[k]) && !findDateRange(block.join(' '))) break;
        if (INSTITUTION_RE.test(eduLines[k])) break;
        block.push(eduLines[k]);
      }
      const joined = block.join(' | ');
      const range = findDateRange(joined);
      let startDate: string | null = formatDateParts(range?.start);
      let endDate: string | null = range ? (range.end.present ? 'Present' : formatDateParts(range.end)) : null;
      if (!range) {
        // "Graduation: May 2025", "Expected 2026", "Class of 2025": a single date is the end date.
        const single = findSingleDate(joined);
        endDate = single ? formatDateParts(single.date) : null;
        startDate = null;
      }
      const degreeMatch = joined.match(
        /\b(b\.?\s?tech|m\.?\s?tech|b\.?\s?e\.?|b\.?\s?sc\.?|m\.?\s?sc\.?|b\.?\s?s\.?|m\.?\s?s\.?|b\.?\s?a\.?|m\.?\s?a\.?|bca|mca|mba|ph\.?\s?d|diploma|bachelor'?s?(?:\s+of\s+[a-z&\s]+)?|master'?s?(?:\s+of\s+[a-z&\s]+)?|higher secondary|senior secondary|intermediate|class\s*(?:x{1,2}|10|12)(?:th)?)\b/i,
      );
      const fieldMatch = joined.match(
        /\b(?:in|of|-|\()\s*(computer science(?:\s+and\s+engineering)?|information technology|software engineering|electronics(?:\s+and\s+communication)?|electrical|mechanical|civil|data science|artificial intelligence(?:\s+and\s+machine learning)?|machine learning|cse|ece|it|aiml)\b/i,
      );
      const nextText = block[1] ? stripDates(block[1], range?.matched) : '';
      educations.push({
        institution: stripDates(line, range?.matched).replace(/\|.*$/, '').slice(0, 120).trim() || line.slice(0, 120),
        degree: degreeMatch?.[0] || nextText.slice(0, 100) || "Bachelor's Degree",
        fieldOfStudy: fieldMatch?.[1] || null,
        startDate,
        endDate,
      });
      if (educations.length >= 4) break;
    }
    if (educations.length === 0) {
      for (const line of lines) {
        if (/\b(b\.?s\.?|m\.?s\.?|bachelor|master|ph\.?d|b\.?tech|university|institute)\b/i.test(line) && educations.length < 3) {
          const range = findDateRange(line);
          educations.push({
            institution: line.slice(0, 120),
            degree: line.slice(0, 120),
            startDate: formatDateParts(range?.start),
            endDate: range ? (range.end.present ? 'Present' : formatDateParts(range.end)) : null,
          });
        }
      }
    }

    const experiences: ParsedResumeData['experiences'] = [];
    const expLines = sections['experience'] ?? [];
    for (let i = 0; i < expLines.length && experiences.length < 15; i++) {
      const line = expLines[i];
      if (isBullet(line)) continue;
      const lineRange = findDateRange(line);
      if (!lineRange && line.length > 140) continue;
      if (!lineRange && !ROLE_RE.test(line)) continue;

      // Header block: this line plus up to two following non-bullet lines (company / title / dates may be split).
      const header = [line];
      let range = lineRange;
      let k = i + 1;
      while (k < expLines.length && header.length < 3 && !isBullet(expLines[k]) && expLines[k].length <= 140) {
        const r = findDateRange(expLines[k]);
        if (r && range) break; // the next dated line starts the next entry
        if (range && VERB_RE.test(expLines[k])) break; // plain-text bullets start right below the header
        if (!r && range && ROLE_RE.test(expLines[k]) && header.length >= 2) break;
        header.push(expLines[k]);
        if (r) range = r;
        k += 1;
      }
      if (!range) {
        // A bare role line with no dates anywhere in its block: still record it, but without dates.
        header.length = 1;
        k = i + 1;
      }

      const cleaned = header.map((h) => stripDates(h, findDateRange(h)?.matched)).filter(Boolean);
      let pieces = cleaned.flatMap((h) => splitHeaderPieces(h));
      // "Software Engineer, Orbit": a comma is the separator only when nothing else split the header.
      if (pieces.length === 1 && ROLE_RE.test(pieces[0])) pieces = pieces[0].split(/,\s+/).map((x) => x.trim()).filter(Boolean);
      const designation = pieces.find((p) => ROLE_RE.test(p)) || pieces[0] || 'Software Engineer';
      const rawCompany =
        pieces.find((p) => p !== designation && !ROLE_RE.test(p) && !LOCATION_ONLY_RE.test(p) && p.length > 1) ||
        pieces.find((p) => p !== designation && !LOCATION_ONLY_RE.test(p) && p.length > 1) ||
        'Company';
      // "Superkalam (YC S23)" -> "Superkalam": forms want the plain company name.
      const company = rawCompany.replace(/\s*\([^)]*\)\s*$/, '').trim() || rawCompany;

      const { bullets, next: j } = readBullets(expLines, k, Boolean(range));

      const present = Boolean(range?.end.present);
      experiences.push({
        company: company.slice(0, 120),
        designation: designation.slice(0, 120),
        employmentType: /intern|trainee|apprentice/i.test(`${designation} ${cleaned.join(' ')}`) ? 'Internship' : 'Full-time',
        startDate: formatDateParts(range?.start),
        endDate: range ? (present ? 'Present' : formatDateParts(range.end)) : null,
        isCurrent: present,
        description: bullets.join('\n') || null,
      });
      i = Math.max(i, j - 1, k - 1);
    }
    if (experiences.length === 0) {
      for (const line of lines) {
        if (ROLE_RE.test(line) && line !== fullName && !isBullet(line) && line.length < 140 && experiences.length < 5) {
          const range = findDateRange(line);
          experiences.push({
            company: 'Company',
            designation: stripDates(line, range?.matched).slice(0, 120),
            startDate: formatDateParts(range?.start),
            endDate: range ? (range.end.present ? 'Present' : formatDateParts(range.end)) : null,
            isCurrent: Boolean(range?.end.present),
          });
        }
      }
    }

    const projects: NonNullable<ParsedResumeData['projects']> = [];
    const projLines = sections['projects'] ?? [];
    for (let i = 0; i < projLines.length && projects.length < 12; ) {
      const line = projLines[i];
      if (isBullet(line) || line.length <= 2 || line.length >= 140) {
        i += 1;
        continue;
      }
      const technologies: string[] = [];
      const addTech = (x: string) => technologies.push(...x.split(/[,|/•]/).map((t) => t.replace(/[().]+$/g, '').trim()).filter((t) => t.length > 0 && t.length <= 30));
      const range = findDateRange(line);
      const [head, ...tail] = stripDates(line, range?.matched).split(/\s*\|\s*/);
      const inlineTech = head.match(/^(.*?)\s*\(([^)]*,[^)]*)\)\s*$/);
      tail.filter((t) => !/https?:|github|live|demo|link/i.test(t)).forEach(addTech);
      if (inlineTech) addTech(inlineTech[2]);
      let k = i + 1;
      const intro: string[] = [];
      const techLine = (l: string) => l.replace(BULLET_RE, '').match(/^(?:tech(?:nologies|nology)?(?: stack| used)?|stack|tools(?: used)?|built with)\s*[:–-]\s*(.+)$/i);
      // Lines between the title and the first bullet: a tech list, a tagline, or a paragraph that describes the project.
      while (k < projLines.length && !isBullet(projLines[k])) {
        const tech = techLine(projLines[k]);
        if (tech) addTech(tech[1]);
        else if (projLines[k].length >= 60 || VERB_RE.test(projLines[k]) || (projLines[k + 1] && isBullet(projLines[k + 1]) && !intro.length && k === i + 1)) intro.push(projLines[k]);
        else break;
        k += 1;
      }
      const { bullets, next } = readBullets(projLines, k, false);
      const body = bullets.filter((b) => {
        const tech = techLine(b);
        if (tech) addTech(tech[1]);
        return !tech;
      });
      projects.push({
        title: (inlineTech?.[1] || head || line).slice(0, 120).trim(),
        description: [...intro, ...body].join('\n') || null,
        ...(technologies.length ? { technologies: [...new Set(technologies)].slice(0, 25) } : {}),
      });
      i = Math.max(next, k, i + 1);
    }

    const currentDesignation = experiences[0]?.designation;
    const locationLine = lines.slice(0, 5).find((l) =>
      /\b(india|usa|united states|uk|canada|delhi|bangalore|bengaluru|mumbai|hyderabad|pune|san francisco|new york|remote)\b/i.test(l),
    );

    return {
      fullName,
      email: emailMatch?.[0],
      phone: phoneMatch?.[0]?.trim(),
      location: locationLine?.split('|').find((part) =>
        /\b(india|usa|delhi|bangalore|bengaluru|mumbai|hyderabad|pune|san francisco|new york|remote)\b/i.test(part),
      )?.trim(),
      currentDesignation,
      linkedinUrl: linkedinMatch?.[0],
      githubUrl: githubMatch?.[0],
      portfolioUrl,
      skills,
      experienceYears: yearsMatch ? Number(yearsMatch[1]) : undefined,
      summary,
      ...(certifications.length ? { certifications } : {}),
      ...(achievements.length ? { achievements } : {}),
      educations,
      experiences,
      projects,
    };
  }
}
