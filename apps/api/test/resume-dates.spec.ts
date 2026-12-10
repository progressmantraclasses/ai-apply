import { findDateRange, findSingleDate, formatDateForControl, formatDateParts, mapSemanticValue, monthCandidates, monthName, parseFlexibleDate, yearOf } from '@applypilot/ats-adapters';
import { ResumeParserService } from '../src/resumes/resume-parser.service';

describe('date helpers', () => {
  it.each([
    ['Jun 2023', 'Jun 2023'],
    ['June, 2023', 'Jun 2023'],
    ['Sept 2023', 'Sep 2023'],
    ['06/2023', 'Jun 2023'],
    ['6-2023', 'Jun 2023'],
    ['2023-06', 'Jun 2023'],
    ["Jun'23", 'Jun 2023'],
    ['Jun ’23', 'Jun 2023'],
    ['June 5, 2023', 'Jun 2023'],
    ['2023', '2023'],
  ])('normalises %s', (raw, out) => {
    expect(formatDateParts(parseFlexibleDate(raw))).toBe(out);
  });

  it('reads present-style end dates', () => {
    for (const w of ['Present', 'current', 'Till Date', 'ongoing']) {
      expect(parseFlexibleDate(w)?.present).toBe(true);
    }
  });

  it.each([
    ['Software Engineer Intern | Acme  Jun 2023 – Aug 2023', 'Jun 2023', 'Aug 2023'],
    ['Acme Corp  06/2022 - 09/2022', 'Jun 2022', 'Sep 2022'],
    ['May 2021 to Present', 'May 2021', 'Present'],
    ['Jan 2020 — Dec 2021', 'Jan 2020', 'Dec 2021'],
    ['2021 - 2025', '2021', '2025'],
    ["Sept '22 – Mar '23", 'Sep 2022', 'Mar 2023'],
  ])('finds the range in %s', (line, s, e) => {
    const r = findDateRange(line)!;
    expect(formatDateParts(r.start)).toBe(s);
    expect(r.end.present ? 'Present' : formatDateParts(r.end)).toBe(e);
  });

  it('does not invent dates from ordinary text', () => {
    expect(findDateRange('Updated the date of 20231 records - today')).toBeNull();
    expect(findDateRange('Built a REST API with 100 endpoints')).toBeNull();
    expect(findSingleDate('Graduation: May 2025')?.date).toEqual({ month: 5, year: 2025 });
  });

  it('formats for the control it fills', () => {
    expect(formatDateForControl('Jun 2023', 'start', { type: 'month' })).toBe('2023-06');
    expect(formatDateForControl('Jun 2023', 'end', { type: 'date' })).toBe('2023-06-30');
    expect(formatDateForControl('Jun 2023', 'start', { placeholder: 'MM/YYYY' })).toBe('06/2023');
    expect(formatDateForControl('Jun 2023', 'start', { placeholder: 'DD/MM/YYYY' })).toBe('01/06/2023');
    expect(formatDateForControl('2023', 'start', {})).toBe('2023');
    expect(formatDateForControl('Present', 'end', {})).toBeUndefined();
    expect(monthCandidates('June')).toEqual(['June', 'Jun', '6', '06']);
    expect(monthName('06/2023')).toBe('June');
    expect(yearOf('Jun’23')).toBe('2023');
  });
});

describe('resume parser dates', () => {
  const parser = new ResumeParserService();

  it('reads dates on the same line, the next line and with odd separators', () => {
    const text = [
      'Shivam Kumar',
      'shivam@example.com | +91 98765 43210 | Delhi, India',
      'EXPERIENCE',
      'Software Engineer Intern | Acme Labs   Jun 2023 – Aug 2023',
      '• Built a dashboard in React',
      '• Cut latency by 40%',
      'Backend Developer',
      'Globex Corporation, Bengaluru',
      'Sept 2023 - Present',
      '- Wrote NestJS services',
      'Data Analyst Intern – Initech (05/2022 - 07/2022)',
      '● Cleaned data with Python',
      'EDUCATION',
      'Maharaja Agrasen Institute of Technology',
      'B.Tech in Computer Science and Engineering | 2021 – 2025',
      'PROJECTS',
      'ApplyPilot',
    ].join('\n');
    const p = parser.parseStructuredText(text);
    expect(p.experiences).toHaveLength(3);
    const [a, b, c] = p.experiences;
    expect(a).toMatchObject({ startDate: 'Jun 2023', endDate: 'Aug 2023', isCurrent: false, employmentType: 'Internship' });
    expect(a.designation).toMatch(/Software Engineer Intern/);
    expect(a.company).toMatch(/Acme Labs/);
    expect(a.description).toContain('React');
    expect(b).toMatchObject({ startDate: 'Sep 2023', endDate: 'Present', isCurrent: true });
    expect(b.designation).toMatch(/Backend Developer/);
    expect(b.company).toMatch(/Globex/);
    expect(c).toMatchObject({ startDate: 'May 2022', endDate: 'Jul 2022' });
    expect(c.company).toMatch(/Initech/);
    expect(p.educations[0]).toMatchObject({ startDate: '2021', endDate: '2025' });
    expect(p.educations[0].institution).toMatch(/Maharaja Agrasen/);
  });

  it('splits company names from dates that the PDF glued on, and reads ranges that share one year', () => {
    const text = [
      'Test Person',
      'Education',
      'Example Institute of Technology, Delhi2023 – 2027',
      'Bachelor of Technology (B.Tech) in Information Technology',
      'Experience',
      'Full Stack Mobile Engineer Intern — Acme Labs (YC S23)Jul – Aug 2026',
      'AI Platform for Aspirants',
      '•Built an AI pipeline',
      '•',
      'Made the solutions AI-assisted for students.',
      'Founding Software Engineer - Globex Pvt LtdNov 2025 – Jul 2026',
      'Short-Form Video Platform — Web + Mobile',
      '•Led a team',
      'Software Developer Intern — The ShelvesApril – Nov 2025',
      '•Built backend services',
      'Products',
      'ExampleApp',
      'Event Platform — Web + Mobile App',
      '•Built scalable platform',
    ].join('\n');
    const p = parser.parseStructuredText(text);
    expect(p.experiences).toHaveLength(3);
    expect(p.experiences[0]).toMatchObject({ company: 'Acme Labs', designation: 'Full Stack Mobile Engineer Intern', startDate: 'Jul 2026', endDate: 'Aug 2026' });
    expect(p.experiences[1]).toMatchObject({ company: 'Globex Pvt Ltd', designation: 'Founding Software Engineer', startDate: 'Nov 2025', endDate: 'Jul 2026' });
    expect(p.experiences[2]).toMatchObject({ company: 'The Shelves', startDate: 'Apr 2025', endDate: 'Nov 2025' });
    expect(p.educations[0]).toMatchObject({ institution: 'Example Institute of Technology, Delhi', startDate: '2023', endDate: '2027' });
  });

  it('recognises "Professional Experience" and a single graduation date', () => {
    const text = [
      'Asha Rao',
      'PROFESSIONAL EXPERIENCE',
      'ML Engineer, Contoso   Jan 2022 – Mar 2024',
      '• Trained models',
      'EDUCATION',
      'IIT Delhi',
      'M.Tech, Expected May 2026',
    ].join('\n');
    const p = parser.parseStructuredText(text);
    expect(p.experiences[0]).toMatchObject({ startDate: 'Jan 2022', endDate: 'Mar 2024' });
    expect(p.educations[0].endDate).toBe('May 2026');
  });
});

describe('autofill values per block', () => {
  const profile = {
    fullName: 'A B',
    experiences: [
      { company: 'Acme', designation: 'Intern', startDate: 'Jun 2023', endDate: 'Aug 2023', isCurrent: false },
      { company: 'Globex', designation: 'Engineer', startDate: 'Sep 2023', endDate: 'Present', isCurrent: true },
    ],
    educations: [{ institution: 'IIT', degree: 'B.Tech', startDate: 'Aug 2021', endDate: 'May 2025' }],
  } as never;

  it('maps experience fields by index and never fills end date for a current job', () => {
    expect(mapSemanticValue('experienceStartMonth', profile, 0)).toBe('June');
    expect(mapSemanticValue('experienceEndYear', profile, 0)).toBe('2023');
    expect(mapSemanticValue('experienceCompany', profile, 1)).toBe('Globex');
    expect(mapSemanticValue('experienceEndMonth', profile, 1)).toBeUndefined();
    expect(mapSemanticValue('experienceCurrent', profile, 1)).toBe('true');
    expect(mapSemanticValue('educationEndMonth', profile, 0)).toBe('May');
    expect(mapSemanticValue('currentCompany', profile)).toBe('Globex');
  });
});

describe('LLM resume extraction', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { normalizeParsedResume } = require('../src/ai/ai-provider') as typeof import('../src/ai/ai-provider');
  const { mergeAiResume } = require('../src/resumes/resume-parser.service') as typeof import('../src/resumes/resume-parser.service');
  const text = [
    'Test Person',
    'Experience',
    'Full Stack Mobile Engineer Intern — Acme Labs (YC S23)Jul – Aug 2026',
    '•Built an AI pipeline for 7,000+ solutions',
    'Founding Software Engineer - Globex Pvt LtdNov 2025 – Jul 2026',
    '•Led a team of 5 engineers',
  ].join('\n');
  const rules = new ResumeParserService().parseStructuredText(text);

  it('cleans model output: canonical dates, no bracket batch in company, present means current', () => {
    const out = normalizeParsedResume({
      experiences: [
        { company: 'Acme Labs (YC S23)', designation: 'Full Stack Mobile Engineer Intern', employmentType: 'Internship', startDate: '2026-07', endDate: '2026-08', description: 'Built an AI pipeline.\n\n- Shipped to 7,000+ solutions' },
        { company: 'Globex Pvt Ltd', designation: 'Founding Software Engineer', startDate: 'Nov 2025', endDate: 'Present' },
        { company: '', designation: 'Ghost' },
      ],
      educations: [{ institution: 'Example Institute', degree: '', startDate: '2023', endDate: '2027' }],
    });
    expect(out.experiences).toHaveLength(2);
    expect(out.experiences![0]).toMatchObject({ company: 'Acme Labs', startDate: 'Jul 2026', endDate: 'Aug 2026', employmentType: 'Internship', isCurrent: false });
    expect(out.experiences![0].description).toContain('7,000+');
    expect(out.experiences![1]).toMatchObject({ endDate: 'Present', isCurrent: true });
    expect(out.educations![0]).toMatchObject({ degree: "Bachelor's Degree", startDate: '2023', endDate: '2027' });
  });

  it('drops invented companies and fills missing dates / description from the rule parse', () => {
    const ai = normalizeParsedResume({
      experiences: [
        { company: 'Acme Labs', designation: 'Full Stack Mobile Engineer Intern', employmentType: 'Internship' },
        { company: 'Totally Invented Inc', designation: 'CEO', startDate: '2020', endDate: '2021' },
      ],
    });
    const merged = mergeAiResume(rules, ai, text);
    expect(merged.parsedBy).toBe('ai');
    expect(merged.experiences).toHaveLength(1);
    expect(merged.experiences[0]).toMatchObject({ company: 'Acme Labs', startDate: 'Jul 2026', endDate: 'Aug 2026' });
    expect(merged.experiences[0].description).toContain('AI pipeline');
  });

  it('keeps the rule-based result when the LLM returns nothing usable', () => {
    expect(mergeAiResume(rules, { skills: ['x'], experiences: [], educations: [] }, text).parsedBy).toBe('rules');
    expect(mergeAiResume(rules, null, text).experiences).toHaveLength(2);
  });
});
