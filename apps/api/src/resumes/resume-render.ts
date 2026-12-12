import type { ParsedResumeData } from '@applypilot/shared-types';

/**
 * Dependency-free, ATS-friendly resume PDF: single column, standard Helvetica (real selectable text, no images or
 * tables), A4, automatic wrapping and page breaks.
 */

const W = 595.28;
const H = 841.89;
const M = 48;
const CONTENT_W = W - 2 * M;

// Helvetica advance widths (1/1000 em) for ASCII 32..126.
const HELV = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278,
  584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944,
  667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500,
  278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
// Plain hyphen: every ATS/text extractor reads it, unlike WinAnsi bullet code 0x95 which some extractors show as "?".
const BULLET = '-';

/** Map text to what WinAnsi/Helvetica can show; unknown characters degrade to '?'. */
export function toLatin(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/•/g, BULLET)
    .replace(/\u0095/g, BULLET)
    .replace(/…/g, '...')
    .replace(/ /g, ' ')
    .replace(/[\r\t]/g, ' ')
    .replace(/[^\x20-\x7E]/g, '?');
}

function textWidth(text: string, size: number, bold: boolean): number {
  let w = 0;
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    w += code >= 32 && code <= 126 ? HELV[code - 32] : 350;
  }
  return (w / 1000) * size * (bold ? 1.08 : 1);
}

function wrap(text: string, size: number, bold: boolean, maxWidth: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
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

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

class Page {
  ops: string[] = [];
}

class Doc {
  pages: Page[] = [new Page()];
  y = H - M;

  get page(): Page {
    return this.pages[this.pages.length - 1];
  }

  ensure(height: number): void {
    if (this.y - height < M) {
      this.pages.push(new Page());
      this.y = H - M;
    }
  }

  line(text: string, opts: { size?: number; bold?: boolean; indent?: number; gap?: number; right?: string } = {}): void {
    const size = opts.size ?? 10;
    const lead = size * 1.28;
    this.ensure(lead);
    this.y -= lead;
    const x = M + (opts.indent ?? 0);
    this.page.ops.push(`BT /${opts.bold ? 'F2' : 'F1'} ${size} Tf ${x.toFixed(2)} ${this.y.toFixed(2)} Td (${esc(toLatin(text))}) Tj ET`);
    if (opts.right) {
      const rx = W - M - textWidth(toLatin(opts.right), size, false);
      this.page.ops.push(`BT /F1 ${size} Tf ${rx.toFixed(2)} ${this.y.toFixed(2)} Td (${esc(toLatin(opts.right))}) Tj ET`);
    }
    this.y -= opts.gap ?? 0;
  }

  paragraph(text: string, opts: { size?: number; bold?: boolean; indent?: number; bullet?: boolean } = {}): void {
    const size = opts.size ?? 10;
    const indent = (opts.indent ?? 0) + (opts.bullet ? 10 : 0);
    const lines = wrap(toLatin(text), size, Boolean(opts.bold), CONTENT_W - indent);
    lines.forEach((l, i) => {
      if (opts.bullet && i === 0) {
        this.ensure(size * 1.28);
        this.page.ops.push(
          `BT /F1 ${size} Tf ${(M + (opts.indent ?? 0)).toFixed(2)} ${(this.y - size * 1.28).toFixed(2)} Td (${esc(BULLET)}) Tj ET`,
        );
      }
      this.line(l, { size, bold: opts.bold, indent });
    });
  }

  heading(title: string): void {
    this.ensure(34);
    this.y -= 8;
    this.line(title.toUpperCase(), { size: 11, bold: true });
    this.page.ops.push(`0.6 w ${M} ${(this.y - 2).toFixed(2)} m ${(W - M).toFixed(2)} ${(this.y - 2).toFixed(2)} l S`);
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
    // object 5 = Info (placeholder to keep numbering simple)
    objs.push('<< /Producer (ApplyPilot) >>');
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

function bulletsOf(description?: string | null): string[] {
  if (!description) return [];
  const parts = description
    .split(/\n+|\s*[•·]\s*/)
    .map((p) => p.replace(/^[-*•]\s*/, '').trim())
    .filter(Boolean);
  return parts.length ? parts : [description.trim()];
}

export function renderResumePdf(data: Partial<ParsedResumeData>): Buffer {
  const d = new Doc();
  d.line(data.fullName || 'Resume', { size: 20, bold: true, gap: 2 });
  const contact = [data.email, data.phone, data.location, data.linkedinUrl, data.githubUrl, data.portfolioUrl].filter(Boolean).join('  |  ');
  if (contact) d.paragraph(contact, { size: 9 });
  if (data.currentDesignation) d.paragraph(data.currentDesignation, { size: 10, bold: true });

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
      d.line(`${e.designation}${e.company ? `, ${e.company}` : ''}`, { bold: true, right: dateRange(e.startDate, e.endDate, e.isCurrent) });
      for (const b of bulletsOf(e.description)) d.paragraph(b, { bullet: true });
      d.gap(4);
    }
  }
  if (data.projects?.length) {
    d.heading('Projects');
    for (const p of data.projects) {
      d.line(`${p.title}${p.technologies?.length ? ` (${p.technologies.join(', ')})` : ''}`, { bold: true });
      for (const b of bulletsOf(p.description)) d.paragraph(b, { bullet: true });
      d.gap(4);
    }
  }
  if (data.educations?.length) {
    d.heading('Education');
    for (const e of data.educations) {
      d.line(`${e.degree}${e.fieldOfStudy ? `, ${e.fieldOfStudy}` : ''}`, { bold: true, right: dateRange(e.startDate, e.endDate) });
      d.paragraph(`${e.institution}${e.grade ? ` - ${e.grade}` : ''}`);
      d.gap(3);
    }
  }
  return d.toBuffer();
}

/** Plain-text version stored as Resume.parsedText so matching / outreach / autofill can read tailored resumes. */
export function resumeToText(data: Partial<ParsedResumeData>): string {
  const lines: string[] = [];
  if (data.fullName) lines.push(data.fullName);
  const contact = [data.email, data.phone, data.location, data.linkedinUrl, data.githubUrl].filter(Boolean).join(' | ');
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
    for (const e of data.educations) lines.push(`${e.degree}, ${e.institution} ${dateRange(e.startDate, e.endDate)}`.trim());
  }
  return lines.join('\n');
}
