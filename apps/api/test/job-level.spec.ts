import { classifyJobLevel, extractExperienceYears, matchesJobFilter, parseJobFilterTypes } from '@applypilot/config';

const c = (title: string, description = '', employmentType?: string) => classifyJobLevel({ title, description, employmentType });

describe('experience extraction', () => {
  it.each([
    ['3+ years of experience with Node.js', 3, null],
    ['Requires 2-4 years of relevant experience', 2, 4],
    ['minimum 5 yrs experience in backend', 5, null],
    ['Experience: 1 year in React', 1, null],
    ['We have been in business for 10 years and love pizza', null, null],
  ])('%s', (text, min, max) => {
    expect(extractExperienceYears(text)).toEqual({ min, max });
  });
});

describe('classifyJobLevel', () => {
  it('detects internships from title, employment type or posting text', () => {
    expect(c('React Native Intern').jobType).toBe('INTERNSHIP');
    expect(c('Software Engineer', '', 'Internship').careerLevel).toBe('INTERN');
    expect(c('Mobile Engineer - React Native (Internship)').fresherFriendly).toBe(true);
    // trainee roles are usually paid full-time fresher jobs, not internships
    expect(c('Software Developer Trainee')).toMatchObject({ jobType: 'UNKNOWN', careerLevel: 'FRESHER', fresherFriendly: true });
    expect(c('Graduate Engineer Trainee', 'Full-time. Campus hiring.').jobType).toBe('FULL_TIME');
  });

  it('marks fresher roles from years or wording, but not senior ones', () => {
    expect(c('Software Engineer', 'Freshers can apply. 0-1 years of experience.', 'Full-time')).toMatchObject({ careerLevel: 'FRESHER', fresherFriendly: true, jobType: 'FULL_TIME' });
    expect(c('Graduate Engineer', 'Campus hiring for 2026 batch')).toMatchObject({ careerLevel: 'FRESHER', fresherFriendly: true });
    expect(c('Junior Backend Developer').careerLevel).toBe('JUNIOR');
    expect(c('Senior Software Engineer', '0-1 years')).toMatchObject({ careerLevel: 'SENIOR', fresherFriendly: false });
    expect(c('Backend Engineer', '5+ years of experience required')).toMatchObject({ careerLevel: 'MID', minYears: 5, fresherFriendly: false });
    expect(c('Staff Engineer', '8+ years of experience')).toMatchObject({ careerLevel: 'SENIOR', fresherFriendly: false });
  });

  it('keeps unknowns unknown instead of guessing', () => {
    expect(c('Product Designer', 'Design things.')).toMatchObject({ careerLevel: 'UNKNOWN', jobType: 'UNKNOWN', minYears: null, fresherFriendly: false });
  });

  it('reads employment type from the posting text when the field is empty', () => {
    expect(c('Data Analyst', 'This is a full-time role in Pune.').jobType).toBe('FULL_TIME');
    expect(c('Data Analyst', 'Part-time, 20 hours a week.').jobType).toBe('PART_TIME');
    expect(c('Designer', '', 'Contract').jobType).toBe('CONTRACT');
  });
});

describe('matchesJobFilter', () => {
  const intern = c('React Native Intern');
  const fresher = c('Software Engineer', '0-1 years of experience. Freshers welcome.', 'Full-time');
  const mid = c('Backend Engineer', '4+ years of experience', 'Full-time');
  const unknown = c('Product Designer', 'Design things.');
  const senior = c('Senior Engineer', '8+ years of experience', 'Full-time');

  it('no types means everything', () => {
    for (const j of [intern, fresher, mid, unknown, senior]) expect(matchesJobFilter(j, { types: [] })).toBe(true);
  });

  it('internship only returns internships', () => {
    expect([intern, fresher, mid, unknown].map((j) => matchesJobFilter(j, { types: ['INTERNSHIP'] }))).toEqual([true, false, false, false]);
  });

  it('fresher returns entry-level full-time roles, not internships or experienced roles', () => {
    expect([intern, fresher, mid, unknown, senior].map((j) => matchesJobFilter(j, { types: ['FRESHER'] }))).toEqual([false, true, false, false, false]);
  });

  it('full-time returns permanent roles of any level and postings with no stated type', () => {
    expect([intern, fresher, mid, unknown, senior].map((j) => matchesJobFilter(j, { types: ['FULL_TIME'] }))).toEqual([false, true, true, true, true]);
  });

  it('types combine (internship OR fresher)', () => {
    expect([intern, fresher, mid].map((j) => matchesJobFilter(j, { types: ['INTERNSHIP', 'FRESHER'] }))).toEqual([true, true, false]);
  });

  it('experience hides jobs asking for more, and entry-level noise once you have 3+ years', () => {
    expect(matchesJobFilter(mid, { types: ['FULL_TIME'], experience: 3 })).toBe(false);
    expect(matchesJobFilter(mid, { types: ['FULL_TIME'], experience: 5 })).toBe(true);
    expect(matchesJobFilter(unknown, { types: [], experience: 2 })).toBe(true); // unknown requirement is not hidden
    expect(matchesJobFilter(fresher, { types: ['FULL_TIME'], experience: 5 })).toBe(false);
    expect(matchesJobFilter(fresher, { types: ['FULL_TIME', 'FRESHER'], experience: 5 })).toBe(true);
  });

  it('parses the filter from a query string safely', () => {
    expect(parseJobFilterTypes('internship, fresher,bogus,FULL_TIME')).toEqual(['INTERNSHIP', 'FRESHER', 'FULL_TIME']);
    expect(parseJobFilterTypes(undefined)).toEqual([]);
  });
});
