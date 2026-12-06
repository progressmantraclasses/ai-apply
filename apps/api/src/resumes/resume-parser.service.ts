import { Injectable, Logger } from '@nestjs/common';
import type { ParsedResumeData } from '@applypilot/shared-types';
import * as mammoth from 'mammoth';
import pdfParse from 'pdf-parse';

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
  'employment',
  'internships',
  'education',
  'academic',
  'projects',
  'skills',
  'technical skills',
  'certifications',
  'achievements',
  'summary',
];

function isSectionHeader(line: string): string | null {
  const clean = line.replace(/[:\-_]/g, '').trim().toLowerCase();
  if (clean.length > 35) return null;
  for (const h of SECTION_HEADERS) {
    if (clean === h || clean.startsWith(h + ' ')) return h;
  }
  return null;
}

@Injectable()
export class ResumeParserService {
  private readonly logger = new Logger(ResumeParserService.name);

  async extractText(buffer: Buffer, fileType: string): Promise<string> {
    const normalized = fileType.toLowerCase();
    try {
      if (normalized.includes('pdf')) {
        const parsed = await pdfParse(buffer);
        return (parsed.text || '').trim();
      }
      if (normalized.includes('wordprocessingml') || normalized.endsWith('docx') || normalized === 'docx') {
        const result = await mammoth.extractRawText({ buffer });
        return (result.value || '').trim();
      }
    } catch (err) {
      this.logger.warn(`Resume binary extraction fallback triggered: ${err instanceof Error ? err.message : String(err)}`);
    }
    return buffer.toString('utf8').replace(/[^\x20-\x7E\r\n\t]/g, ' ').trim();
  }

  parseStructuredText(rawText: string): ParsedResumeData {
    const text = rawText || '';
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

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
    const skills = KNOWN_SKILLS.filter((skill) => {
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
    for (const line of lines) {
      const header = isSectionHeader(line);
      if (header) {
        if (header.includes('experience') || header.includes('employment') || header.includes('internships')) {
          currentSection = 'experience';
        } else if (header.includes('education') || header.includes('academic')) {
          currentSection = 'education';
        } else if (header.includes('projects')) {
          currentSection = 'projects';
        } else {
          currentSection = header;
        }
        sections[currentSection] = sections[currentSection] || [];
      } else {
        sections[currentSection] = sections[currentSection] || [];
        sections[currentSection].push(line);
      }
    }

    const educations: ParsedResumeData['educations'] = [];
    const eduLines = sections['education'] ?? [];
    for (let i = 0; i < eduLines.length; i++) {
      const line = eduLines[i];
      if (/\b(university|institute|college|school|academy|iit|nit|iiit)\b/i.test(line)) {
        const nextLine = eduLines[i + 1] && !/\b(university|institute|college|school)\b/i.test(eduLines[i + 1]) ? eduLines[i + 1] : '';
        const datePair = `${line} ${nextLine}`.match(
          /((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s*\d{4}|\b(?:19|20)\d{2}\b)\s*[-–to]+\s*((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s*\d{4}|\b(?:19|20)\d{2}\b|present|expected)/i,
        );
        const degreeMatch = `${line} ${nextLine}`.match(
          /\b(b\.?tech|m\.?tech|b\.?e\.?|b\.?s\.?|m\.?s\.?|bachelor'?s?(?:\s+of\s+[a-z\s]+)?|master'?s?(?:\s+of\s+[a-z\s]+)?|bca|mca|ph\.?d)\b/i,
        );
        const fieldMatch = `${line} ${nextLine}`.match(
          /\b(?:in|of)\s+(computer science|information technology|software engineering|electronics|electrical|mechanical|data science|artificial intelligence|cse|it)\b/i,
        );
        educations.push({
          institution: line.replace(/\|.*$/, '').slice(0, 120).trim(),
          degree: degreeMatch?.[0] || nextLine.slice(0, 100) || "Bachelor's Degree",
          fieldOfStudy: fieldMatch?.[1] || null,
          startDate: datePair?.[1] || null,
          endDate: datePair?.[2] || null,
        });
      }
    }
    if (educations.length === 0) {
      for (const line of lines) {
        if (/\b(b\.?s\.?|m\.?s\.?|bachelor|master|ph\.?d|b\.?tech|university|institute)\b/i.test(line) && educations.length < 3) {
          educations.push({
            institution: line.slice(0, 120),
            degree: line.slice(0, 120),
          });
        }
      }
    }

    const experiences: ParsedResumeData['experiences'] = [];
    const expLines = sections['experience'] ?? [];
    for (let i = 0; i < expLines.length; i++) {
      const line = expLines[i];
      const datePair = line.match(
        /((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s*\d{4}|\b(?:19|20)\d{2}\b)\s*[-–to]+\s*((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s*\d{4}|\b(?:19|20)\d{2}\b|present|current)/i,
      );
      const isRoleLine =
        !line.startsWith('•') &&
        !line.startsWith('-') &&
        (/\b(engineer|developer|intern|architect|manager|lead|consultant|analyst)\b/i.test(line) || Boolean(datePair));

      if (isRoleLine && experiences.length < 6) {
        const cleanTitle = line.replace(datePair?.[0] || '', '').replace(/[|•–-]+$/, '').trim();
        const parts = cleanTitle.split(/\s*(?:@|\bat\b|\||—|–)\s*/i).filter(Boolean);
        const designation = parts[0] || cleanTitle || 'Software Engineer';
        const company = parts[1] || (expLines[i + 1] && !expLines[i + 1].startsWith('•') ? expLines[i + 1] : 'Company');

        const bullets: string[] = [];
        let j = i + 1;
        while (j < expLines.length && bullets.length < 5) {
          const b = expLines[j];
          if (b.startsWith('•') || b.startsWith('-') || b.startsWith('*')) {
            bullets.push(b.replace(/^[•\-*]\s*/, ''));
            j++;
          } else {
            break;
          }
        }

        experiences.push({
          company: company.slice(0, 120),
          designation: designation.slice(0, 120),
          employmentType: designation.toLowerCase().includes('intern') ? 'Internship' : 'Full-time',
          startDate: datePair?.[1] || null,
          endDate: datePair?.[2] || null,
          isCurrent: /present|current/i.test(datePair?.[2] || ''),
          description: bullets.join('\n') || null,
        });
      }
    }
    if (experiences.length === 0) {
      for (const line of lines) {
        if (/\b(engineer|developer|architect|intern|manager|lead)\b/i.test(line) && line !== fullName && experiences.length < 5) {
          experiences.push({
            company: 'Extracted from resume',
            designation: line.slice(0, 120),
          });
        }
      }
    }

    const projects: NonNullable<ParsedResumeData['projects']> = [];
    const projLines = sections['projects'] ?? [];
    for (let i = 0; i < projLines.length && projects.length < 5; i++) {
      const line = projLines[i];
      if (!line.startsWith('•') && !line.startsWith('-') && line.length > 2 && line.length < 100) {
        const desc = projLines[i + 1]?.startsWith('•') || projLines[i + 1]?.startsWith('-')
          ? projLines[i + 1].replace(/^[•\-]\s*/, '')
          : undefined;
        projects.push({
          title: line.replace(/\|.*$/, '').trim(),
          description: desc || null,
        });
      }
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
      summary: lines.slice(0, 4).join(' ').slice(0, 500) || undefined,
      educations,
      experiences,
      projects,
    };
  }
}
