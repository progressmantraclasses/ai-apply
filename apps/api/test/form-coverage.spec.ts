/**
 * Coverage table for real application-form questions. It runs the public service method with NO AI key, so every
 * value here comes from saved data, never from a model.
 *   'text'  -> exactly this value (for dropdowns: exactly this option)
 *   MISSING -> we do not know it: it must stay empty and be flagged
 *   AI      -> an open question: must be left for the AI step, never filled with a stock sentence
 */
import type { CandidateProfileDto, FormField } from '@applypilot/shared-types';
import { AIService } from '../src/ai/ai.module';
import { MockAIProvider } from '../src/ai/ai-provider';

const MISSING = Symbol('missing');
const AI = Symbol('ai');
type Expected = string | typeof MISSING | typeof AI;
type Row = [label: string, type: string, options: string[] | null, expected: Expected, extra?: Partial<FormField> & { maxLength?: number }];

const YN = ['Yes', 'No'];

export const experienced = {
  id: 'p1',
  userId: 'u1',
  fullName: 'Arjun Kumar Rao',
  email: 'arjun@example.com',
  phone: '+917065273202',
  location: 'Bengaluru, Karnataka, India',
  linkedinUrl: 'https://linkedin.com/in/arjunrao',
  githubUrl: 'https://github.com/arjunrao',
  portfolioUrl: 'https://arjun.dev',
  currentDesignation: 'Backend Engineer',
  experienceYears: 3.5,
  expectedSalary: '18 LPA',
  noticePeriod: '30 days',
  isDefault: true,
  skills: [{ name: 'Node.js', yearsOfExperience: 3 }, { name: 'PostgreSQL' }, { name: 'Docker' }, { name: 'React' }],
  experiences: [
    { company: 'Orbit', designation: 'Backend Engineer', employmentType: 'Full-time', isCurrent: true, startDate: 'Jan 2023', endDate: 'Present', description: '- Built the order-sync service in Node.js and PostgreSQL, cutting sync latency by 40%.' },
    { company: 'Zeta', designation: 'Software Intern', employmentType: 'Internship', startDate: 'Jun 2022', endDate: 'Dec 2022', description: '- Built a React dashboard for support agents.' },
  ],
  projects: [{ title: 'LedgerLite', description: 'Expense tracker with role-based access.', technologies: ['Redis'] }],
  educations: [{ institution: 'IIT Delhi', degree: 'B.Tech', fieldOfStudy: 'Computer Science', startDate: 'Aug 2018', endDate: 'May 2022', grade: '8.4 CGPA' }],
  preferences: {
    preferredJobLocations: ['Bengaluru', 'Hyderabad'],
    personal: { middleName: 'Kumar', birthday: '2000-03-14', phoneType: 'Mobile' },
    address: { streetAddress: '12 MG Road', city: 'Bengaluru', state: 'Karnataka', country: 'India', postalCode: '560001' },
    screening: { requiresSponsorship: 'no', authorizedToWork: 'yes', willingToRelocate: 'yes', remotePreference: 'hybrid', salaryCurrency: 'INR', salaryMin: 1800000, salaryMax: 2200000 },
    academics: { batchYear: 2022, degree: 'B.Tech', branch: 'Computer Science', cgpa: 8.4, tenthPercent: 94, twelfthPercent: 91, activeBacklogs: 0 },
    other: { languages: ['English', 'Hindi'], defaultSource: 'LinkedIn' },
    links: { otherWebsites: ['https://leetcode.com/arjunrao'] },
    writing: { voice: 'friendly', headline: 'Backend engineer who likes payments' },
  },
} as unknown as CandidateProfileDto;

export const fresher = {
  id: 'p2',
  userId: 'u1',
  fullName: 'Riya Sharma',
  email: 'riya@example.com',
  phone: '9876543210',
  location: 'Pune, Maharashtra, India',
  experienceYears: 0,
  expectedSalary: '6 LPA',
  noticePeriod: 'Immediate',
  isDefault: true,
  skills: [{ name: 'Java' }, { name: 'Python' }],
  experiences: [],
  projects: [],
  educations: [{ institution: 'NIT Surathkal', degree: 'B.Tech', fieldOfStudy: 'Information Technology', startDate: 'Aug 2023', endDate: 'May 2027' }],
  preferences: { screening: { eeoDefault: 'answer', authorizedToWorkUS: 'no', requiresSponsorship: 'yes' }, eeo: { gender: 'Female', hispanic: 'no', disability: 'No' } },
} as unknown as CandidateProfileDto;

export const bare = { id: 'p3', userId: 'u1', fullName: 'Sam', isDefault: true, skills: [], experiences: [], educations: [], projects: [] } as unknown as CandidateProfileDto;

const EXPERIENCED: Row[] = [
  // names and contact
  ['First Name', 'text', null, 'Arjun'],
  ['Middle Name', 'text', null, 'Kumar'],
  ['Last Name', 'text', null, 'Rao'],
  ['Surname', 'text', null, 'Rao'],
  ['Given name', 'text', null, 'Arjun'],
  ['Full Name (as per Aadhaar)', 'text', null, 'Arjun Kumar Rao'],
  ['Name', 'text', null, 'Arjun Kumar Rao'],
  ['What is your name?', 'text', null, 'Arjun Kumar Rao'],
  ['Candidate Name', 'text', null, 'Arjun Kumar Rao'],
  ['Email ID', 'email', null, 'arjun@example.com'],
  ['E-mail address', 'text', null, 'arjun@example.com'],
  ['Mobile Number', 'tel', null, '+917065273202'],
  ['Contact No.', 'text', null, '+917065273202'],
  ['WhatsApp number', 'tel', null, MISSING],
  ['Country code', 'select', ['United States (+1)', 'United Kingdom (+44)', 'India (+91)', 'Bangladesh (+880)'], 'India (+91)'],
  ['Phone country code', 'select', ['+1', '+44', '+91', '+971'], '+91'],
  ['Phone type', 'select', ['Home', 'Mobile', 'Work'], 'Mobile'],
  ["Father's Full Name", 'text', null, MISSING],
  ['Emergency contact phone', 'tel', null, MISSING],
  ['Alternate mobile number', 'tel', null, MISSING],
  ['Reference email', 'email', null, MISSING],
  ['Date of birth', 'text', null, '14/03/2000', { placeholder: 'DD/MM/YYYY' }],
  ['DOB', 'date', null, '2000-03-14'],
  ['Are you at least 18 years of age?', 'radio', YN, 'Yes'],
  // address
  ['Current Location', 'text', null, 'Bengaluru, Karnataka, India'],
  ['Current city', 'select', ['Mumbai', 'Bangalore', 'Pune'], 'Bangalore'],
  ['City', 'text', null, 'Bengaluru'],
  ['State', 'select', ['Karnataka', 'Kerala'], 'Karnataka'],
  ['Country', 'select', ['British Indian Ocean Territory', 'India', 'Indonesia'], 'India'],
  ['Country of residence', 'select', ['IND', 'USA'], 'IND'],
  ['PIN Code', 'text', null, '560001'],
  ['Address Line 1', 'text', null, '12 MG Road'],
  ['Address Line 2', 'text', null, MISSING],
  ['Preferred job location', 'text', null, 'Bengaluru, Hyderabad'],
  ['Preferred location', 'select', ['Delhi', 'Hyderabad', 'Chennai'], 'Hyderabad'],
  // links
  ['LinkedIn Profile URL', 'url', null, 'https://linkedin.com/in/arjunrao'],
  ['Github', 'text', null, 'https://github.com/arjunrao'],
  ['Portfolio / Personal website', 'url', null, 'https://arjun.dev'],
  ['LeetCode profile link', 'text', null, 'https://leetcode.com/arjunrao'],
  ['Company website', 'url', null, MISSING],
  // education
  ['Highest qualification', 'select', ['10th', '12th', 'Diploma', 'Graduate', 'Post Graduate'], 'Graduate'],
  ['Highest level of education', 'select', ['High School', "Bachelor's Degree", "Master's Degree"], "Bachelor's Degree"],
  ['Degree', 'select', ['B.Sc', 'B.Tech/B.E.', 'M.Tech'], 'B.Tech/B.E.'],
  ['Specialization', 'select', ['Civil', 'Computer Science & Engineering', 'Electronics'], 'Computer Science & Engineering'],
  ['Branch', 'select', ['CSE', 'ECE', 'ME'], 'CSE'],
  ['College / University Name', 'text', null, 'IIT Delhi'],
  ['University Roll Number', 'text', null, MISSING],
  ['College location', 'text', null, MISSING],
  ['CGPA', 'number', null, '8.4'],
  ['Graduation CGPA (out of 10)', 'text', null, '8.4'],
  ['Graduation percentage', 'number', null, MISSING],
  ['Class X percentage', 'number', null, '94'],
  ['12th / Diploma percentage', 'text', null, '91'],
  ['10th passing year', 'number', null, MISSING],
  ['Year of graduation', 'select', ['2021', '2022', '2023'], '2022'],
  ['Passing year', 'number', null, '2022'],
  ['Do you have any active backlogs?', 'radio', YN, 'No'],
  ['Are you currently enrolled in a degree programme?', 'radio', YN, 'No'],
  ["Do you have a Bachelor's degree?", 'radio', YN, 'Yes'],
  // experience
  ['Total experience (in years)', 'number', null, '3.5'],
  ['Total Experience', 'select', ['0-1 years', '1-3 years', '3-5 years', '5+ years'], '3-5 years'],
  ['Total work experience in months', 'number', null, '42'],
  ['Relevant experience in years', 'number', null, MISSING],
  ['How many years of experience do you have with Node.js?', 'number', null, '3'],
  ['How many years of work experience do you have with Kubernetes?', 'number', null, MISSING],
  ['How many years of React experience do you have?', 'number', null, '0.5'],
  ['Do you have experience with PostgreSQL?', 'radio', YN, 'Yes'],
  ['Do you have experience with Salesforce?', 'radio', YN, MISSING],
  ['Are you a fresher or experienced?', 'radio', ['Fresher', 'Experienced'], 'Experienced'],
  ['Current company', 'text', null, 'Orbit'],
  ['Current / Last employer', 'text', null, 'Orbit'],
  ['Current designation', 'text', null, 'Backend Engineer'],
  ['Are you currently employed?', 'radio', YN, 'Yes'],
  ['Number of internships completed', 'number', null, '1'],
  ['Have you completed any internships?', 'radio', YN, 'Yes'],
  ['Any gap in education (years)?', 'number', null, MISSING],
  // logistics
  ['Notice period', 'text', null, '30 days'],
  ['Notice period (in days)', 'number', null, '30'],
  ['Notice Period', 'select', ['Immediate', '15 Days or less', '1 Month', '2 Months', '3 Months'], '1 Month'],
  ['Notice period', 'select', ['Serving Notice Period', '0-15 days', '16-30 days', '31-60 days'], '16-30 days'],
  ['Are you an immediate joiner?', 'radio', YN, 'No'],
  ['Can you join within 30 days?', 'radio', YN, 'Yes'],
  ['Can you join within 15 days?', 'radio', YN, 'No'],
  ['Are you currently serving your notice period?', 'radio', YN, MISSING],
  ['Last working day', 'date', null, MISSING],
  ['Earliest start date', 'date', null, '2026-07-15'],
  ['Current CTC', 'text', null, MISSING],
  ['Current annual salary (in LPA)', 'number', null, MISSING],
  ['Expected CTC (in LPA)', 'number', null, '18'],
  ['Expected CTC', 'select', ['10-15 LPA', '15-20 LPA', '20+ LPA'], '15-20 LPA'],
  ['Expected salary in USD', 'number', null, MISSING],
  ['Expected monthly stipend', 'number', null, MISSING],
  // authorization and mobility
  ['Are you legally authorized to work in India?', 'radio', YN, 'Yes'],
  ['Are you legally authorized to work in the United States?', 'radio', YN, MISSING],
  ['Are you authorized to work in Germany?', 'radio', YN, MISSING],
  ['Will you now or in the future require visa sponsorship?', 'radio', YN, 'No'],
  ['Are you authorized to work in India without sponsorship?', 'radio', YN, 'Yes'],
  ['Are you willing to relocate?', 'select', ['Yes, I am willing', 'No'], 'Yes, I am willing'],
  ['Are you open to a hybrid work model?', 'radio', YN, 'Yes'],
  ['Preferred work mode', 'select', ['Remote', 'Hybrid', 'On-site'], 'Hybrid'],
  ['Are you comfortable working night shifts?', 'radio', YN, MISSING],
  ['Do you have a valid passport?', 'radio', YN, MISSING],
  ['Do you have your own laptop?', 'radio', YN, MISSING],
  ['Have you previously worked at Northwind?', 'radio', YN, MISSING],
  ['Have you ever been convicted of a crime?', 'radio', YN, MISSING],
  ['Are you bound by a non-compete agreement?', 'radio', YN, MISSING],
  // source, consent, identity numbers
  ['How did you hear about us?', 'select', ['Naukri', 'LinkedIn', 'Employee referral', 'Other'], 'LinkedIn'],
  ['How did you hear about this job?', 'text', null, 'LinkedIn'],
  ['Were you referred by a current employee?', 'radio', YN, MISSING],
  ['Languages known', 'text', null, 'English, Hindi'],
  ['Key skills', 'text', null, 'Node.js, PostgreSQL, Docker, React'],
  ['I agree to the Terms and Conditions and Privacy Policy', 'checkbox', null, MISSING],
  ['I certify that the information provided is true', 'checkbox', null, MISSING],
  ['Do you consent to a background check?', 'radio', YN, MISSING],
  ['Send me WhatsApp job alerts', 'checkbox', null, MISSING],
  ['Aadhaar number', 'text', null, MISSING],
  ['PAN', 'text', null, MISSING],
  ['Employee ID of referrer', 'text', null, MISSING],
  ['Rate your Python skills from 1 to 10', 'number', null, MISSING],
  // EEO: saved choice is "decline"
  ['Gender', 'select', ['Male', 'Female', 'Prefer not to say'], 'Prefer not to say'],
  ['Gender', 'radio', ['Male', 'Female'], MISSING],
  ['Do you have a disability?', 'radio', ['Yes, I have a disability', 'No, I do not have a disability', 'I do not want to answer'], 'I do not want to answer'],
  ['Do you have a disability?', 'radio', YN, MISSING],
  ['Ethnicity', 'select', ['Asian', 'White', 'Decline to self-identify'], 'Decline to self-identify'],
  ['Category (General / OBC / SC / ST)', 'select', ['General', 'OBC', 'SC', 'ST'], MISSING],
  ['Nationality', 'select', ['Indian', 'American'], MISSING],
  ['Marital status', 'select', ['Single', 'Married'], MISSING],
  // open questions
  ['Why do you want to work at Northwind?', 'textarea', null, AI],
  ['Why should we hire you?', 'text', null, AI],
  ['Why should you be hired for this role?', 'textarea', null, AI],
  ['Describe a project you are proud of', 'textarea', null, AI],
  ['Tell us about yourself', 'text', null, AI],
  ['Cover letter', 'textarea', null, AI],
  ['What excites you about our company?', 'textarea', null, AI],
  ['Describe your experience with distributed systems', 'textarea', null, AI],
  ['Please state your biggest achievement in your current role', 'textarea', null, AI],
];

const FRESHER: Row[] = [
  ['Last Name', 'text', null, 'Sharma'],
  ['Country code', 'select', ['United States (+1)', 'India (+91)'], 'India (+91)'],
  ['Mobile number', 'tel', null, '9876543210'],
  ['Total experience', 'select', ['Fresher', '1-2 years', '3+ years'], 'Fresher'],
  ['Are you a fresher?', 'radio', YN, 'Yes'],
  ['Years of experience in Java', 'number', null, '0'],
  ['Relevant experience (years)', 'number', null, '0'],
  ['Notice period', 'select', ['Immediately available', '15 days', '30 days'], 'Immediately available'],
  ['Are you an immediate joiner?', 'radio', YN, 'Yes'],
  ['Expected annual CTC in INR', 'number', null, '600000'],
  ['Year of graduation', 'select', ['2026', '2027', '2028'], '2027'],
  ['Are you currently enrolled in a degree programme?', 'radio', YN, 'Yes'],
  ["Do you have a Bachelor's degree?", 'radio', YN, MISSING],
  ['Branch', 'select', ['CSE', 'IT', 'ECE'], 'IT'],
  ['CGPA', 'text', null, MISSING],
  ['Current company', 'text', null, MISSING],
  ['Number of internships completed', 'number', null, '0'],
  ['Are you authorized to work in the US?', 'radio', YN, 'No'],
  ['Are you authorized to work in the US without sponsorship?', 'radio', YN, 'No'],
  ['Will you require sponsorship?', 'radio', YN, 'Yes'],
  ['Gender', 'radio', ['Male', 'Female', 'Other'], 'Female'],
  ['Gender', 'select', ['Man', 'Woman', 'Non-binary'], 'Woman'],
  ['Are you Hispanic or Latino?', 'radio', YN, 'No'],
  ['Disability status', 'select', ['Yes, I have a disability', 'No, I do not have a disability', 'I do not want to answer'], 'No, I do not have a disability'],
  ['Veteran status', 'select', ['I am a veteran', 'I am not a veteran', 'I do not wish to answer'], 'I do not wish to answer'],
];

const BARE: Row[] = [
  ['Last Name', 'text', null, MISSING],
  ['Email', 'email', null, MISSING],
  ['Phone', 'tel', null, MISSING],
  ['Country', 'select', ['India', 'United States'], MISSING],
  ['Notice period', 'text', null, MISSING],
  ['Expected CTC', 'text', null, MISSING],
  ['Total experience', 'number', null, MISSING],
  ['Will you require sponsorship?', 'radio', YN, MISSING],
  ['Are you willing to relocate?', 'radio', YN, MISSING],
  ['How did you hear about us?', 'select', ['LinkedIn', 'Other'], MISSING],
  ['CGPA', 'number', null, MISSING],
  ['College', 'text', null, MISSING],
  ['Do you have experience with Java?', 'radio', YN, MISSING],
];

export const TABLE: Array<[string, CandidateProfileDto, Row[]]> = [
  ['experienced', experienced, EXPERIENCED],
  ['fresher', fresher, FRESHER],
  ['bare', bare, BARE],
];

export const fieldOf = ([label, type, options, , extra]: Row, i: number): FormField =>
  ({ id: `q${i}`, name: `q${i}`, label, type, required: true, options: options ?? undefined, ...extra }) as FormField;

export function serviceFor(profile: CandidateProfileDto, provider = new MockAIProvider()) {
  const prisma = {
    userSetting: { findUnique: async () => null },
    subscription: { findFirst: async () => null },
    automationSession: { findMany: async () => [] },
    resume: { findFirst: async () => null },
    job: { findUnique: async () => null },
    answerBankEntry: { findMany: async () => [] },
    aiGeneration: { create: async () => ({}) },
  };
  const svc = new AIService(prisma as never, { getById: async () => profile } as never);
  jest.spyOn(svc, 'getProvider').mockReturnValue(provider);
  return svc;
}

const REAL_TIMERS = ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] as const;

describe('form field coverage without AI', () => {
  beforeAll(() => {
    jest.useFakeTimers({ now: new Date('2026-06-15T06:00:00Z'), doNotFake: [...REAL_TIMERS] });
  });
  afterAll(() => {
    jest.useRealTimers();
  });

  it.each(TABLE)('%s profile: every field is right, or empty and flagged', async (_name, profile, rows) => {
    // A form with its own country-code field takes the local number (next test), so those rows are a form of their own.
    const isDial = (r: Row) => /\b(country|isd|dial\w*)[ -]?(phone )?code\b/i.test(r[0]);
    const all = rows.map(fieldOf);
    const fill = (fields: FormField[]) =>
      serviceFor(profile).fillForm('u1', { profileId: profile.id, jobTitle: 'Backend Engineer', companyName: 'Northwind', fields });
    const [main, dial] = await Promise.all([fill(all.filter((_, i) => !isDial(rows[i]))), fill(all.filter((_, i) => isDial(rows[i])))]);
    const res = { mappedValues: { ...main.mappedValues, ...dial.mappedValues }, missingFields: [...main.missingFields, ...dial.missingFields] };
    const wrong: string[] = [];
    let right = 0;
    rows.forEach((row, i) => {
      const got = (res.mappedValues as Record<string, string>)[`q${i}`];
      const want = row[3];
      const ok = typeof want === 'string' ? got === want : got === undefined && res.missingFields.includes(row[0]);
      if (ok) right++;
      else wrong.push(`${row[0]} [${row[1]}${row[2] ? `: ${row[2].join(' | ')}` : ''}] want ${String(want)}, got ${JSON.stringify(got)}`);
    });
    if (process.env.COVERAGE_REPORT) process.stdout.write(`\n${_name}: ${right}/${rows.length}\n${wrong.join('\n')}\n`);
    expect(wrong).toEqual([]);
  });

  it('gives the local number when the form has a separate country-code field', async () => {
    const res = await serviceFor(experienced).fillForm('u1', {
      profileId: experienced.id,
      fields: [
        { id: 'cc', name: 'cc', label: 'Country Code', type: 'select', required: true, options: ['+1', '+91', '+971'] },
        { id: 'ph', name: 'ph', label: 'Mobile Number', type: 'tel', required: true },
      ] as FormField[],
    });
    expect(res.mappedValues).toEqual({ cc: '+91', ph: '7065273202' });
  });
});
