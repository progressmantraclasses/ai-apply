import JSZip from 'jszip';
import type { ParsedResumeData } from '@applypilot/shared-types';
import { toLatin } from './pdf-text';

export { toLatin };

/**
 * Dependency-light, ATS-friendly resume output.
 *  - PDF: single column, standard Helvetica (real selectable text, no images or tables), A4, automatic wrapping.
 *    Latin letters with accents (é, ñ, ü, ø ...) render as they are; other scripts are romanised in the PDF
 *    (see pdf-text.ts), the DOCX export keeps them.
 *  - DOCX: Unicode safe, plain paragraphs with real text, same sections and templates.
 *  - 3 templates (classic / compact / modern) and a page-fit step so a resume stays within 1 or 2 pages.
 */

export type ResumeTemplate = 'classic' | 'compact' | 'modern';
export const RESUME_TEMPLATES: ResumeTemplate[] = ['classic', 'compact', 'modern'];

export interface RenderOptions {
  template?: ResumeTemplate;
  /** Trim the least important bullets (oldest roles first) until the PDF fits. */
  maxPages?: number;
  /** Use the dense template when that brings the resume down to fewer pages. */
  preferFewerPages?: boolean;
}

interface TemplateCfg {
  margin: number;
  body: number;
  name: number;
  heading: number;
  rule: boolean;
  lead: number;
  headingGap: number;
  itemGap: number;
}

const TEMPLATES: Record<ResumeTemplate, TemplateCfg> = {
  classic: { margin: 48, body: 10, name: 20, heading: 11, rule: true, lead: 1.28, headingGap: 8, itemGap: 4 },
  compact: { margin: 40, body: 9, name: 18, heading: 10, rule: true, lead: 1.2, headingGap: 6, itemGap: 2 },
  modern: { margin: 52, body: 10.5, name: 22, heading: 11.5, rule: false, lead: 1.34, headingGap: 10, itemGap: 5 },
};

const W = 595.28;
const H = 841.89;

// Helvetica advance widths (1/1000 em) for ASCII 32..126.
const HELV = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278,
  584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944,
  667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500,
  278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
// Plain hyphen: every ATS/text extractor reads it, unlike WinAnsi bullet code 0x95 which some extractors show as "?".
const BULLET = '-';

function charWidth(code: number): number {
  if (code >= 32 && code <= 126) return HELV[code - 32];
  if (code >= 0xc0 && code <= 0xdf) return 667; // accented capitals
  if (code >= 0xe0 && code <= 0xff) return 556; // accented lowercase
  return 350;
}

function textWidth(text: string, size: number, bold: boolean): number {
  let w = 0;
  for (const ch of text) w += charWidth(ch.charCodeAt(0));
  return (w / 1000) * size * (bold ? 1.08 : 1);
}

function wrap(text: string, size: number, bold: boolean, maxWidth: number): string[] {
  const out: string[] = [];
  let line = '';
  // A link or token wider than the page is broken instead of running off the paper.
  const fit = (word: string): string[] => {
    if (word.length < 40 || textWidth(word, size, bold) <= maxWidth) return [word];
    const parts: string[] = [];
    let cur = '';
    for (const ch of word) {
      if (textWidth(cur + ch, size, bold) > maxWidth) {
        parts.push(cur);
        cur = '';
      }
      cur += ch;
    }
    return cur ? [...parts, cur] : parts;
  };
  for (const word of text.split(/\s+/).filter(Boolean).flatMap(fit)) {
    const next = line ? `${line} ${word}` : word;
    if (textWidth(next, size, bold) <= maxWidth || !line) line = next;
    else {
      out.push(line);
      line = word;
    }
  }
  if (line) out.push(line);
  return out;
}

// Latin-1 bytes must be written as octal escapes inside a PDF string so the content stream stays pure ASCII.
const esc = (s: string) =>
  s
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/[\u0080-ÿ]/g, (c) => `\\${c.charCodeAt(0).toString(8).padStart(3, '0')}`);

class Page {
  ops: string[] = [];
}

class Doc {
  pages: Page[] = [new Page()];
  y: number;
  constructor(
    readonly cfg: TemplateCfg,
    /** Line breaks already worked out; page fitting lays the same text out many times. */
    private readonly wraps: Map<string, string[]> = new Map(),
  ) {
    this.y = H - cfg.margin;
  }

  get M(): number {
    return this.cfg.margin;
  }
  get contentW(): number {
    return W - 2 * this.cfg.margin;
  }
  get page(): Page {
    return this.pages[this.pages.length - 1];
  }

  private wrapped(text: string, size: number, bold: boolean, width: number): string[] {
    const k = `${size}|${bold}|${width.toFixed(1)}|${text}`;
    let lines = this.wraps.get(k);
    if (!lines) this.wraps.set(k, (lines = wrap(toLatin(text), size, bold, width)));
    return lines;
  }

  ensure(height: number): void {
    if (this.y - height < this.M) {
      this.pages.push(new Page());
      this.y = H - this.M;
    }
  }

  line(text: string, opts: { size?: number; bold?: boolean; indent?: number; gap?: number; right?: string } = {}): void {
    const size = opts.size ?? this.cfg.body;
    const lead = size * this.cfg.lead;
    this.ensure(lead);
    this.y -= lead;
    const x = this.M + (opts.indent ?? 0);
    this.page.ops.push(`BT /${opts.bold ? 'F2' : 'F1'} ${size} Tf ${x.toFixed(2)} ${this.y.toFixed(2)} Td (${esc(toLatin(text))}) Tj ET`);
    if (opts.right) {
      const rx = W - this.M - textWidth(toLatin(opts.right), size, false);
      this.page.ops.push(`BT /F1 ${size} Tf ${rx.toFixed(2)} ${this.y.toFixed(2)} Td (${esc(toLatin(opts.right))}) Tj ET`);
    }
    this.y -= opts.gap ?? 0;
  }

  paragraph(text: string, opts: { size?: number; bold?: boolean; indent?: number; bullet?: boolean } = {}): void {
    const size = opts.size ?? this.cfg.body;
    const indent = (opts.indent ?? 0) + (opts.bullet ? 10 : 0);
    const lines = this.wrapped(text, size, Boolean(opts.bold), this.contentW - indent);
    lines.forEach((l, i) => {
      if (opts.bullet && i === 0) {
        this.ensure(size * this.cfg.lead);
        this.page.ops.push(
          `BT /F1 ${size} Tf ${(this.M + (opts.indent ?? 0)).toFixed(2)} ${(this.y - size * this.cfg.lead).toFixed(2)} Td (${esc(BULLET)}) Tj ET`,
        );
      }
      this.line(l, { size, bold: opts.bold, indent });
    });
  }

  /** Bold left text with a right-aligned date. A long left part wraps instead of printing over the date. */
  titleLine(left: string, right?: string): void {
    const size = this.cfg.body;
    const room = this.contentW - (right ? textWidth(toLatin(right), size, false) + 12 : 0);
    // Keep the title together with at least one line of its text.
    this.ensure(size * this.cfg.lead * 2);
    this.wrapped(left, size, true, room).forEach((l, i) => this.line(l, { bold: true, right: i === 0 ? right : undefined }));
  }

  heading(title: string): void {
    this.ensure(34);
    this.y -= this.cfg.headingGap;
    this.line(title.toUpperCase(), { size: this.cfg.heading, bold: true });
    if (this.cfg.rule) this.page.ops.push(`0.6 w ${this.M} ${(this.y - 2).toFixed(2)} m ${(W - this.M).toFixed(2)} ${(this.y - 2).toFixed(2)} l S`);
    this.y -= 4;
  }

  gap(n: number): void {
    this.y -= n;
  }

  toBuffer(): Buffer {
    const objs: string[] = [];
    const total = this.pages.length;
    // 1 catalog, 2 pages, 3 F1, 4 F2, 5 info, then per page: content (6+2i) and page (7+2i)
    const kids = this.pages.map((_, i) => `${7 + i * 2} 0 R`).join(' ');
    objs.push('<< /Type /Catalog /Pages 2 0 R >>');
    objs.push(`<< /Type /Pages /Kids [${kids}] /Count ${total} >>`);
    objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    objs.push('<< /Producer (ApplyJobs) >>');
    this.pages.forEach((p, i) => {
      const stream = p.ops.join('\n');
      objs.push(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`);
      objs.push(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`,
      );
    });
    let out = '%PDF-1.4\n';
    const offsets: number[] = [];
    objs.forEach((o, i) => {
      offsets.push(Buffer.byteLength(out, 'latin1'));
      out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    });
    const xref = Buffer.byteLength(out, 'latin1');
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
    for (const off of offsets) out += `${String(off).padStart(10, '0')} 00000 n \n`;
    out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return Buffer.from(out, 'latin1');
  }
}

function dateRange(start?: string | null, end?: string | null, current?: boolean): string {
  const s = (start || '').trim();
  const e = current ? 'Present' : (end || '').trim();
  return [s, e].filter(Boolean).join(' - ');
}

export function bulletsOf(description?: string | null): string[] {
  if (!description) return [];
  const parts = description
    .split(/\n+|\s*[•·]\s*/)
    .map((p) => p.replace(/^[-*•]\s*/, '').trim())
    .filter(Boolean);
  return parts.length ? parts : [description.trim()];
}

type WrapCache = Map<string, string[]>;

function buildDoc(data: Partial<ParsedResumeData>, cfg: TemplateCfg, wraps?: WrapCache): Doc {
  const d = new Doc(cfg, wraps);
  d.line(data.fullName || 'Resume', { size: cfg.name, bold: true, gap: 2 });
  const contact = [data.email, data.phone, data.location, data.linkedinUrl, data.githubUrl, data.portfolioUrl].filter(Boolean).join('  |  ');
  if (contact) d.paragraph(contact, { size: cfg.body - 1 });
  if (data.currentDesignation) d.paragraph(data.currentDesignation, { bold: true });

  if (data.summary?.trim()) {
    d.heading('Summary');
    d.paragraph(data.summary.trim());
  }
  if (data.skills?.length) {
    d.heading('Skills');
    d.paragraph(data.skills.join(', '));
  }
  if (data.experiences?.length) {
    d.heading('Experience');
    for (const e of data.experiences) {
      d.titleLine(`${e.designation}${e.company ? `, ${e.company}` : ''}`, dateRange(e.startDate, e.endDate, e.isCurrent));
      for (const b of bulletsOf(e.description)) d.paragraph(b, { bullet: true });
      d.gap(cfg.itemGap);
    }
  }
  if (data.projects?.length) {
    d.heading('Projects');
    for (const p of data.projects) {
      d.titleLine(`${p.title}${p.technologies?.length ? ` (${p.technologies.join(', ')})` : ''}`);
      for (const b of bulletsOf(p.description)) d.paragraph(b, { bullet: true });
      d.gap(cfg.itemGap);
    }
  }
  if (data.educations?.length) {
    d.heading('Education');
    for (const e of data.educations) {
      d.titleLine(`${e.degree}${e.fieldOfStudy ? `, ${e.fieldOfStudy}` : ''}`, dateRange(e.startDate, e.endDate));
      d.paragraph(`${e.institution}${e.grade ? ` - ${e.grade}` : ''}`);
      d.gap(cfg.itemGap - 1);
    }
  }
  if (data.certifications?.length) {
    d.heading('Certifications');
    for (const c of data.certifications) d.paragraph(c, { bullet: true });
  }
  if (data.achievements?.length) {
    d.heading('Achievements');
    for (const a of data.achievements) d.paragraph(a, { bullet: true });
  }
  return d;
}

/** Rates how much a line matters for the target job; higher is kept longer when space runs out. */
export type LineWeight = (line: string) => number;

/**
 * Removes one bullet from the role/project that currently has the most (older ones first on ties): its last bullet, or
 * the one with the lowest weight. Never goes below `minBullets`. Returns the removed line, or null when nothing is left.
 */
function trimOneBullet(data: Partial<ParsedResumeData>, minBullets: number, weight?: LineWeight): string | null {
  type Item = { description?: string | null };
  const items: Item[] = [...(data.experiences ?? []).slice().reverse(), ...(data.projects ?? []).slice().reverse()];
  let best: { item: Item; n: number } | null = null;
  for (const item of items) {
    const n = bulletsOf(item.description).length;
    if (n > minBullets && (!best || n > best.n)) best = { item, n };
  }
  if (!best) return null;
  const bullets = bulletsOf(best.item.description);
  let at = bullets.length - 1;
  if (weight) for (let i = bullets.length - 1; i > 0; i -= 1) if (weight(bullets[i]) < weight(bullets[at])) at = i;
  const [removed] = bullets.splice(at, 1);
  best.item.description = bullets.join('\n');
  return removed;
}

export interface FittedResume {
  /** The data that is actually printed. */
  data: ParsedResumeData;
  pdf: Buffer;
  pages: number;
  /** Lines left out to stay within the page limit. Jobs, projects, dates and sections are never removed. */
  removed: string[];
}

/** Renders within `maxPages`: a denser template first, and only then the least important bullets are dropped. */
export function fitResume(data: ParsedResumeData, opts: RenderOptions & { maxPages: number; weight?: LineWeight }): FittedResume {
  const cfg = TEMPLATES[opts.template ?? 'classic'];
  // Work on a copy so trimming never edits the caller's data.
  const copy: ParsedResumeData = JSON.parse(JSON.stringify(data));
  const removed: string[] = [];
  const wraps: WrapCache = new Map();
  let doc = buildDoc(copy, cfg, wraps);
  if (cfg !== TEMPLATES.compact && (doc.pages.length > opts.maxPages || (opts.preferFewerPages && doc.pages.length > 1))) {
    // A denser template before dropping any content.
    const dense = buildDoc(copy, TEMPLATES.compact, wraps);
    if (dense.pages.length < doc.pages.length) doc = dense;
  }
  for (const minBullets of [2, 1]) {
    for (let i = 0; i < 400 && doc.pages.length > opts.maxPages; i += 1) {
      const line = trimOneBullet(copy, minBullets, opts.weight);
      if (line === null) break;
      removed.push(line);
      doc = buildDoc(copy, TEMPLATES.compact, wraps);
    }
  }
  return { data: copy, pdf: doc.toBuffer(), pages: doc.pages.length, removed };
}

export function renderResumePdf(data: Partial<ParsedResumeData>, opts: RenderOptions = {}): Buffer {
  if (!opts.maxPages) return buildDoc(data, TEMPLATES[opts.template ?? 'classic']).toBuffer();
  return fitResume(data as ParsedResumeData, { ...opts, maxPages: opts.maxPages }).pdf;
}

export function pdfPageCount(pdf: Buffer): number {
  const m = pdf.toString('latin1').match(/\/Type \/Pages [^>]*\/Count (\d+)/);
  return m ? Number(m[1]) : 1;
}

// ---------------------------------------------------------------------------------------------------------------
// DOCX

const xml = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // strip characters that are invalid in XML 1.0
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

const run = (text: string, o: { bold?: boolean; size?: number } = {}) =>
  `<w:r><w:rPr>${o.bold ? '<w:b/>' : ''}${o.size ? `<w:sz w:val="${Math.round(o.size * 2)}"/>` : ''}</w:rPr><w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;

function para(
  runs: string,
  o: { spaceBefore?: number; spaceAfter?: number; rule?: boolean; hanging?: boolean; tabRight?: boolean } = {},
): string {
  const ppr = [
    `<w:spacing w:before="${o.spaceBefore ?? 0}" w:after="${o.spaceAfter ?? 40}"/>`,
    o.hanging ? '<w:ind w:left="284" w:hanging="284"/>' : '',
    o.tabRight ? '<w:tabs><w:tab w:val="right" w:pos="10200"/></w:tabs>' : '',
    o.rule ? '<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="1" w:color="000000"/></w:pBdr>' : '',
  ].join('');
  return `<w:p><w:pPr>${ppr}</w:pPr>${runs}</w:p>`;
}

export async function renderResumeDocx(data: Partial<ParsedResumeData>, opts: RenderOptions = {}): Promise<Buffer> {
  const cfg = TEMPLATES[opts.template ?? 'classic'];
  const body: string[] = [];
  const heading = (t: string) => body.push(para(run(t.toUpperCase(), { bold: true, size: cfg.heading }), { spaceBefore: 160, rule: cfg.rule }));
  const bullet = (t: string) => body.push(para(run(`- ${t}`, { size: cfg.body }), { hanging: true }));
  const titleLine = (left: string, right?: string) =>
    body.push(para(run(left, { bold: true, size: cfg.body }) + (right ? `<w:r><w:tab/></w:r>${run(right, { size: cfg.body })}` : ''), { tabRight: Boolean(right), spaceBefore: 60 }));

  body.push(para(run(data.fullName || 'Resume', { bold: true, size: cfg.name }), { spaceAfter: 20 }));
  const contact = [data.email, data.phone, data.location, data.linkedinUrl, data.githubUrl, data.portfolioUrl].filter(Boolean).join('  |  ');
  if (contact) body.push(para(run(contact, { size: cfg.body - 1 })));
  if (data.currentDesignation) body.push(para(run(data.currentDesignation, { bold: true, size: cfg.body })));
  if (data.summary?.trim()) {
    heading('Summary');
    body.push(para(run(data.summary.trim(), { size: cfg.body })));
  }
  if (data.skills?.length) {
    heading('Skills');
    body.push(para(run(data.skills.join(', '), { size: cfg.body })));
  }
  if (data.experiences?.length) {
    heading('Experience');
    for (const e of data.experiences) {
      titleLine(`${e.designation}${e.company ? `, ${e.company}` : ''}`, dateRange(e.startDate, e.endDate, e.isCurrent) || undefined);
      for (const b of bulletsOf(e.description)) bullet(b);
    }
  }
  if (data.projects?.length) {
    heading('Projects');
    for (const p of data.projects) {
      titleLine(`${p.title}${p.technologies?.length ? ` (${p.technologies.join(', ')})` : ''}`);
      for (const b of bulletsOf(p.description)) bullet(b);
    }
  }
  if (data.educations?.length) {
    heading('Education');
    for (const e of data.educations) {
      titleLine(`${e.degree}${e.fieldOfStudy ? `, ${e.fieldOfStudy}` : ''}`, dateRange(e.startDate, e.endDate) || undefined);
      body.push(para(run(`${e.institution}${e.grade ? ` - ${e.grade}` : ''}`, { size: cfg.body })));
    }
  }
  if (data.certifications?.length) {
    heading('Certifications');
    data.certifications.forEach(bullet);
  }
  if (data.achievements?.length) {
    heading('Achievements');
    data.achievements.forEach(bullet);
  }

  const margin = Math.round(cfg.margin * 20);
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="${margin}" w:right="${margin}" w:bottom="${margin}" w:left="${margin}" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri" w:eastAsia="Calibri"/><w:sz w:val="${Math.round(cfg.body * 2)}"/></w:rPr></w:rPrDefault></w:docDefaults></w:styles>`;
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>',
  );
  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  );
  zip.file(
    'word/_rels/document.xml.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
  );
  zip.file('word/document.xml', documentXml);
  zip.file('word/styles.xml', stylesXml);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

/** Plain-text version stored as Resume.parsedText so matching / outreach / autofill can read tailored resumes. */
export function resumeToText(data: Partial<ParsedResumeData>): string {
  const lines: string[] = [];
  if (data.fullName) lines.push(data.fullName);
  const contact = [data.email, data.phone, data.location, data.linkedinUrl, data.githubUrl, data.portfolioUrl].filter(Boolean).join(' | ');
  if (contact) lines.push(contact);
  if (data.summary) lines.push('', 'SUMMARY', data.summary);
  if (data.skills?.length) lines.push('', 'SKILLS', data.skills.join(', '));
  if (data.experiences?.length) {
    lines.push('', 'EXPERIENCE');
    for (const e of data.experiences) {
      lines.push(`${e.designation}, ${e.company} ${dateRange(e.startDate, e.endDate, e.isCurrent)}`.trim());
      for (const b of bulletsOf(e.description)) lines.push(`- ${b}`);
    }
  }
  if (data.projects?.length) {
    lines.push('', 'PROJECTS');
    for (const p of data.projects) {
      lines.push(`${p.title}${p.technologies?.length ? ` (${p.technologies.join(', ')})` : ''}`);
      for (const b of bulletsOf(p.description)) lines.push(`- ${b}`);
    }
  }
  if (data.educations?.length) {
    lines.push('', 'EDUCATION');
    for (const e of data.educations) lines.push(`${[e.degree, e.fieldOfStudy, e.institution, e.grade].filter(Boolean).join(', ')} ${dateRange(e.startDate, e.endDate)}`.trim());
  }
  if (data.certifications?.length) lines.push('', 'CERTIFICATIONS', ...data.certifications.map((c) => `- ${c}`));
  if (data.achievements?.length) lines.push('', 'ACHIEVEMENTS', ...data.achievements.map((a) => `- ${a}`));
  return lines.join('\n');
}

// ---------------------------------------------------------------------------------------------------------------
// Cover letters (same templates as the resume, so the two documents match)

export interface LetterDoc {
  name: string;
  contact?: string;
  /** Full letter text: blocks separated by blank lines; single newlines inside a block stay as lines. */
  text: string;
}

const letterBlocks = (text: string): string[][] =>
  text
    .split(/\n{2,}/)
    .map((b) => b.split('\n').map((l) => l.trim()).filter(Boolean))
    .filter((b) => b.length);

export function renderLetterPdf(letter: LetterDoc, opts: { template?: ResumeTemplate } = {}): Buffer {
  const cfg = TEMPLATES[opts.template ?? 'classic'];
  const d = new Doc(cfg);
  d.line(letter.name || 'Cover Letter', { size: cfg.name, bold: true, gap: 2 });
  if (letter.contact) d.paragraph(letter.contact, { size: cfg.body - 1 });
  d.gap(14);
  for (const block of letterBlocks(letter.text)) {
    for (const line of block) d.paragraph(line);
    d.gap(cfg.body * 0.9);
  }
  return d.toBuffer();
}

export async function renderLetterDocx(letter: LetterDoc, opts: { template?: ResumeTemplate } = {}): Promise<Buffer> {
  const cfg = TEMPLATES[opts.template ?? 'classic'];
  const body: string[] = [para(run(letter.name || 'Cover Letter', { bold: true, size: cfg.name }), { spaceAfter: 20 })];
  if (letter.contact) body.push(para(run(letter.contact, { size: cfg.body - 1 }), { spaceAfter: 240 }));
  for (const block of letterBlocks(letter.text)) {
    block.forEach((line, i) => body.push(para(run(line, { size: cfg.body }), { spaceAfter: i === block.length - 1 ? 160 : 20 })));
  }
  const margin = Math.round(cfg.margin * 20);
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="${margin}" w:right="${margin}" w:bottom="${margin}" w:left="${margin}" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  );
  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  );
  zip.file('word/document.xml', documentXml);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
