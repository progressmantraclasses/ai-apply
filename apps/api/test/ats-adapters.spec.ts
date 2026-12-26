import {
  attachDocumentToInput,
  checkFileAccept,
  detectATSAdapter,
  getAdapterByPlatform,
  inferSemanticKey,
  listAdapterPlatforms,
  mapSemanticValue,
} from '@applypilot/ats-adapters';

describe('ATSAdapters', () => {
  it('detects Greenhouse, Lever, Ashby, Workday, LinkedIn, and all extended ATS platforms', async () => {
    expect((await detectATSAdapter('https://boards.greenhouse.io/acme/jobs/1234'))?.platform).toBe('GREENHOUSE');
    expect((await detectATSAdapter('https://jobs.lever.co/acme/abc-123'))?.platform).toBe('LEVER');
    expect((await detectATSAdapter('https://jobs.ashbyhq.com/acme/xyz-456'))?.platform).toBe('ASHBY');
    expect((await detectATSAdapter('https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/123'))?.platform).toBe('WORKDAY');
    expect((await detectATSAdapter('https://www.linkedin.com/jobs/view/390001234/'))?.platform).toBe('LINKEDIN');
    expect((await detectATSAdapter('https://jobs.smartrecruiters.com/Acme/12345'))?.platform).toBe('SMARTRECRUITERS');
    expect((await detectATSAdapter('https://apply.workable.com/acme/j/ABC123/'))?.platform).toBe('WORKABLE');
    expect((await detectATSAdapter('https://acme.bamboohr.com/careers/42'))?.platform).toBe('BAMBOOHR');
    expect((await detectATSAdapter('https://careers-acme.icims.com/jobs/1234/job'))?.platform).toBe('ICIMS');
    expect((await detectATSAdapter('https://ats.rippling.com/acme/jobs/123'))?.platform).toBe('RIPPLING');
    expect((await detectATSAdapter('https://acme.taleo.net/careersection/ex/jobdetail.ftl'))?.platform).toBe('TALEO');
    expect((await detectATSAdapter('https://jobs.jobvite.com/acme/job/o123'))?.platform).toBe('JOBVITE');
    expect((await detectATSAdapter('https://acme.recruitee.com/o/software-engineer'))?.platform).toBe('RECRUITEE');
    expect((await detectATSAdapter('https://www.indeed.com/viewjob?jk=abc123'))?.platform).toBe('INDEED');
    expect((await detectATSAdapter('https://wellfound.com/jobs/12345-engineer'))?.platform).toBe('WELLFOUND');
    expect((await detectATSAdapter('https://www.naukri.com/job-listings-software-engineer-123'))?.platform).toBe('NAUKRI');
    expect((await detectATSAdapter('https://internshala.com/internship/detail/software-dev'))?.platform).toBe('INTERNSHALA');
    expect((await detectATSAdapter('https://docs.google.com/forms/d/e/1FAIpQLScExample/viewform'))?.platform).toBe('GOOGLE_FORMS');
    expect((await detectATSAdapter('https://example.com/careers/software-engineer'))?.platform).toBe('GENERIC');
    expect(await detectATSAdapter('https://example.com/about')).toBeNull();
    expect(listAdapterPlatforms().length).toBeGreaterThanOrEqual(19);
  });

  it('enforces manual-only submission on LinkedIn and Workday', async () => {
    const linkedin = getAdapterByPlatform('LINKEDIN')!;
    const workday = getAdapterByPlatform('WORKDAY')!;
    expect(linkedin.supportsAutoSubmit).toBe(false);
    expect(workday.supportsAutoSubmit).toBe(false);

    const res = await linkedin.submitApplication('RESTRICTED_AUTOMATION', true);
    expect(res.submitted).toBe(false);
    expect(res.status).toBe('MANUAL_REQUIRED');
  });

  it('blocks Greenhouse submission without explicit user approval', async () => {
    const greenhouse = getAdapterByPlatform('GREENHOUSE')!;
    const res = await greenhouse.submitApplication('RESTRICTED_AUTOMATION', false);
    expect(res.submitted).toBe(false);
    expect(res.status).toBe('AWAITING_APPROVAL');
  });

  it('maps Education fields (school, degree, discipline, dates) and separates cover letter from resume', () => {
    expect(inferSemanticKey('Resume/CV', 'resume', 'file')).toBe('resume');
    expect(inferSemanticKey('Cover Letter', 'cover_letter', 'file')).toBe('coverLetter');
    expect(inferSemanticKey('School', 'school', 'text')).toBe('educationSchool');
    expect(inferSemanticKey('Degree', 'degree', 'text')).toBe('educationDegree');
    expect(inferSemanticKey('Discipline', 'discipline', 'text')).toBe('educationFieldOfStudy');
    expect(inferSemanticKey('Start date month', 'start_month', 'text')).toBe('educationStartMonth');
    expect(inferSemanticKey('Start date year', 'start_year', 'text')).toBe('educationStartYear');
    expect(inferSemanticKey('End date month', 'end_month', 'text')).toBe('educationEndMonth');
    expect(inferSemanticKey('End date year', 'end_year', 'text')).toBe('educationEndYear');

    const profile = {
      id: 'p1',
      userId: 'u1',
      fullName: 'Alex Rivera',
      isDefault: true,
      educations: [
        {
          institution: 'University of California, Berkeley',
          degree: "Bachelor's Degree",
          fieldOfStudy: 'Computer Science',
          startDate: 'September 2016',
          endDate: 'May 2020',
        },
      ],
    };

    expect(mapSemanticValue('educationSchool', profile)).toBe('University of California, Berkeley');
    expect(mapSemanticValue('educationDegree', profile)).toBe("Bachelor's Degree");
    expect(mapSemanticValue('educationFieldOfStudy', profile)).toBe('Computer Science');
    expect(mapSemanticValue('educationStartMonth', profile)).toBe('September');
    expect(mapSemanticValue('educationStartYear', profile)).toBe('2016');
    expect(mapSemanticValue('educationEndMonth', profile)).toBe('May');
    expect(mapSemanticValue('educationEndYear', profile)).toBe('2020');
  });

  it('distinguishes verified internship count from total work experience years for freshers', () => {
    expect(inferSemanticKey('How many internships have you completed?', 'internships', 'number')).toBe('internshipCount');
    expect(inferSemanticKey('Internship experience', 'internship_exp', 'text')).toBe('internshipCount');
    expect(inferSemanticKey('Years of experience', 'years_experience', 'number')).toBe('experienceYears');

    const fresherNoInternships = {
      id: 'p-fresher-0',
      userId: 'u1',
      fullName: 'Riya Sharma',
      isDefault: true,
      experienceYears: 0,
      experiences: [],
    };
    expect(mapSemanticValue('internshipCount', fresherNoInternships)).toBe('0');
    expect(mapSemanticValue('experienceYears', fresherNoInternships)).toBe('0');

    const fresherFourInternships = {
      id: 'p-fresher-4',
      userId: 'u1',
      fullName: 'Shivam Tiwari',
      isDefault: true,
      experienceYears: 0,
      experiences: [
        { company: 'Alpha', designation: 'Backend Engineer Intern', employmentType: 'Internship' },
        { company: 'Beta', designation: 'Software Intern', employmentType: 'Full-time' },
        { company: 'Gamma', designation: 'SDE', employmentType: 'Internship' },
        { company: 'Delta', designation: 'AI/ML Intern', employmentType: 'Internship' },
      ],
    };
    expect(mapSemanticValue('internshipCount', fresherFourInternships)).toBe('4');
    expect(mapSemanticValue('experienceYears', fresherFourInternships)).toBe('0');
  });

  it('ignores LinkedIn search filter pills when Easy Apply modal is not open and extracts Easy Apply job title/company', async () => {
    const linkedin = getAdapterByPlatform('LINKEDIN')!;
    const makeBtn = (aria: string, text: string) => ({
      tagName: 'BUTTON',
      textContent: text,
      disabled: false,
      offsetParent: {},
      ownerDocument: undefined,
      classList: { contains: () => false },
      getAttribute: (attr: string) => (attr === 'aria-label' ? aria : null),
      closest: () => null,
      getBoundingClientRect: () => ({ width: 120, height: 36 }),
    });
    const easyBtn = makeBtn('Easy Apply to Software Engineer at CallKaro AI', 'Easy Apply');
    const mockDoc = {
      querySelector: (sel: string) => {
        if (sel.includes('easy-apply-modal') || sel.includes('.artdeco-modal')) return null;
        return null;
      },
      querySelectorAll: (sel: string) => {
        if (sel.includes('jobs-apply-button') || sel.includes('button')) return [easyBtn];
        return [];
      },
    } as unknown as Document;

    const schema = await linkedin.detectForm(mockDoc);
    expect(schema.fields).toEqual([]);

    const details = await linkedin.extractJobDetails(
      'https://www.linkedin.com/jobs/search-results/?currentJobId=4497135865',
      mockDoc,
    );
    expect(details.externalJobId).toBe('4497135865');
    expect(details.title).toBe('Software Engineer');
    expect(details.companyName).toBe('CallKaro AI');

    // Also verify 2026 SDUI modal ([aria-modal="true"] without Ember .jobs-easy-apply-modal class) is recognized
    const nextBtnClicks: number[] = [];
    const phoneInput: Record<string, unknown> = {
      tagName: 'INPUT',
      type: 'tel',
      id: 'phone-field',
      name: 'phoneNumber',
      attributes: new Map<string, string>(),
      getAttribute(a: string) {
        if (a === 'type') return 'tel';
        if (a === 'id') return 'phone-field';
        if (a === 'name') return 'phoneNumber';
        return this.attributes instanceof Map ? this.attributes.get(a) ?? null : null;
      },
      setAttribute(a: string, v: string) {
        if (this.attributes instanceof Map) this.attributes.set(a, v);
      },
      hasAttribute: (a: string) => a === 'required',
      closest: () => null,
      parentElement: { querySelector: () => ({ textContent: 'Phone*' }) },
    };
    const nextBtn = {
      tagName: 'BUTTON',
      textContent: 'Next',
      offsetParent: {},
      getAttribute: () => null,
      getBoundingClientRect: () => ({ width: 90, height: 36 }),
      scrollIntoView: () => undefined,
      click: () => nextBtnClicks.push(1),
    };
    const sduiDialog: Record<string, unknown> = {
      tagName: 'DIV',
      textContent: 'Apply to CallKaro AI Contact info Email Phone country code Phone* Resume Next',
      offsetParent: {},
      ownerDocument: undefined,
      getAttribute: (a: string) => (a === 'aria-modal' ? 'true' : null),
      getBoundingClientRect: () => ({ width: 640, height: 700 }),
      querySelector: (sel: string) => {
        if (sel.includes('input')) return phoneInput;
        return null;
      },
      querySelectorAll: (sel: string) => {
        if (sel.includes('button')) return [nextBtn];
        if (sel.includes('input')) return [phoneInput];
        return [];
      },
    };
    const modalDoc = {
      querySelector: () => null,
      querySelectorAll: (sel: string) => {
        if (sel.includes('aria-modal') || sel.includes('role="dialog"')) return [sduiDialog];
        return [];
      },
    } as unknown as Document;

    expect(linkedin.getFormStatus?.(modalDoc).ready).toBe(true);
    const modalSchema = await linkedin.detectForm(modalDoc);
    expect(modalSchema.fields.length).toBe(1);
    expect(modalSchema.fields[0].semanticKey).toBe('phone');
    expect(linkedin.triggerNextStep?.(modalDoc).triggered).toBe(true);
    expect(nextBtnClicks.length).toBe(1);

    // Phone country code maps dial code separately from phone number
    expect(inferSemanticKey('Phone country code', 'countryCode', 'select')).toBe('phoneCountryCode');
    expect(inferSemanticKey('Phone', 'phoneNumber', 'tel')).toBe('phone');
    expect(
      mapSemanticValue('phoneCountryCode', {
        id: 'p-dial',
        userId: 'u1',
        fullName: 'Shivam Tiwari',
        isDefault: true,
        phone: '+91 7065273202',
        location: 'Delhi, India',
      }),
    ).toBe('+91');
  });

  it('supports Workday multi-step Apply Manually, listbox detection, Save and Continue, and Submit protection', async () => {
    const workday = getAdapterByPlatform('WORKDAY')!;
    const clicks: string[] = [];

    const firstNameInput = {
      tagName: 'INPUT',
      type: 'text',
      id: 'fn',
      name: 'firstName',
      attributes: new Map<string, string>(),
      getAttribute(a: string) {
        if (a === 'data-automation-id') return 'legalNameSection_firstName';
        if (a === 'id') return 'fn';
        if (a === 'type') return 'text';
        return this.attributes.get(a) ?? null;
      },
      setAttribute(a: string, v: string) {
        this.attributes.set(a, v);
      },
      hasAttribute: () => true,
      closest: () => null,
    };

    const countryDropdownBtn = {
      tagName: 'BUTTON',
      id: 'country-btn',
      textContent: 'Select One',
      offsetParent: {},
      attributes: new Map<string, string>(),
      getAttribute(a: string) {
        if (a === 'aria-haspopup') return 'listbox';
        if (a === 'data-automation-id') return 'country-phone-code';
        if (a === 'id') return 'country-btn';
        return this.attributes.get(a) ?? null;
      },
      setAttribute(a: string, v: string) {
        this.attributes.set(a, v);
      },
      hasAttribute: () => false,
      closest: () => null,
    };

    const saveAndContinueBtn = {
      tagName: 'BUTTON',
      textContent: 'Save and Continue',
      offsetParent: {},
      getAttribute: (a: string) => (a === 'data-automation-id' ? 'bottom-navigation-next-button' : null),
      getBoundingClientRect: () => ({ width: 140, height: 40 }),
      scrollIntoView: () => undefined,
      dispatchEvent: () => true,
      click: () => clicks.push('Save and Continue'),
    };

    const submitBtn = {
      tagName: 'BUTTON',
      textContent: 'Submit',
      offsetParent: {},
      getAttribute: (a: string) => (a === 'data-automation-id' ? 'bottom-navigation-next-button' : null),
      getBoundingClientRect: () => ({ width: 120, height: 40 }),
      scrollIntoView: () => undefined,
      dispatchEvent: () => true,
      click: () => clicks.push('Submit'),
    };

    const makeWdDoc = (mode: 'step1' | 'review') => {
      const qAll = (sel: string) => {
        if (sel.includes('button[aria-haspopup="listbox"]') || sel.includes('input')) {
          return mode === 'step1' ? [firstNameInput, countryDropdownBtn] : [];
        }
        return [];
      };
      return {
        body: { textContent: 'My Information', innerHTML: '', querySelector: () => null, querySelectorAll: qAll },
        querySelector: (sel: string) => {
          if (sel.includes('bottom-navigation-next-button')) {
            return mode === 'step1' ? saveAndContinueBtn : submitBtn;
          }
          if (sel.includes('progressBarActiveStep')) {
            return { textContent: mode === 'step1' ? 'My Information' : 'Review' };
          }
          return null;
        },
        querySelectorAll: qAll,
      } as unknown as Document;
    };

    const step1Doc = makeWdDoc('step1');
    const step1Status = workday.getFormStatus?.(step1Doc);
    expect(step1Status?.ready).toBe(true);
    expect(step1Status?.atFinalReview).toBe(false);

    const schema = await workday.detectForm(step1Doc);
    expect(schema.fields.map((f) => f.semanticKey)).toEqual(['firstName', 'phoneCountryCode']);

    const nextRes = workday.triggerNextStep?.(step1Doc);
    expect(nextRes?.triggered).toBe(true);
    expect(clicks).toEqual(['Save and Continue']);

    // Review screen MUST NOT auto-click Submit
    const reviewDoc = makeWdDoc('review');
    const reviewTrigger = workday.triggerNextStep?.(reviewDoc);
    expect(reviewTrigger?.triggered).toBe(false);
    expect(reviewTrigger?.atFinalReview).toBe(true);
    expect(clicks).toEqual(['Save and Continue']);
  });

  it('detects all top 20 Indian and MNC ATS platforms (Darwinbox, Zoho Recruit, Keka, Freshteam, TurboHire, Unstop, etc.)', async () => {
    const urls: Array<[string, string]> = [
      ['https://swiggy.darwinbox.in/ms/candidate/careers/job-123', 'DARWINBOX'],
      ['https://acme.zohorecruit.in/jobs/Careers/12345', 'ZOHO_RECRUIT'],
      ['https://acme.keka.com/careers/apply?jobId=123', 'KEKA'],
      ['https://acme.greythr.com/hire/jobs/123', 'GREYTHR'],
      ['https://acme.freshteam.com/jobs/abc-dev', 'FRESHTEAM'],
      ['https://careers.turbohire.co/job/software-engineer', 'TURBOHIRE'],
      ['https://app.pyjamahr.com/careers?company=acme', 'PYJAMAHR'],
      ['https://jobs.skillate.com/jobs/acme/123', 'SKILLATE'],
      ['https://careers.zimyo.com/jobs/123', 'ZIMYO'],
      ['https://www.foundit.in/job/software-engineer-123', 'FOUNDIT'],
      ['https://unstop.com/jobs/sde-intern-12345', 'UNSTOP'],
      ['https://cutshort.io/job/backend-developer-123', 'CUTSHORT'],
      ['https://www.hirist.tech/j/software-developer-123', 'HIRIST'],
      ['https://www.instahyre.com/job-123-backend-engineer/', 'INSTAHYRE'],
      ['https://app.joinsuperset.com/students/jobprofiles/123', 'SUPERSET'],
      ['https://fa.em2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/job/123', 'ORACLE_RECRUITING'],
      ['https://career4.successfactors.com/career?company=tata', 'SUCCESSFACTORS'],
      ['https://acme.eightfold.ai/careers/job/12345', 'EIGHTFOLD'],
      ['https://apna.co/jobs/software-engineer-delhi', 'APNA'],
      ['https://www.shine.com/jobs/software-engineer/12345', 'SHINE'],
      ['https://in.indeed.com/viewjob?jk=abc123', 'INDEED'],
    ];

    for (const [url, expectedPlatform] of urls) {
      const detected = await detectATSAdapter(url);
      expect(detected?.platform).toBe(expectedPlatform);
      expect(detected?.supportsAutoSubmit).toBe(false);
    }

    expect(listAdapterPlatforms().length).toBeGreaterThanOrEqual(40);
  });

  it('infers & maps unified and extended autofill fields and respects autofillDisabledFields toggles', () => {
    expect(inferSemanticKey('Legal Name', 'legal_name', 'text')).toBe('fullName');
    expect(inferSemanticKey('Middle Name', 'middle', 'text')).toBe('middleName');
    expect(inferSemanticKey('Preferred Name', 'pref', 'text')).toBe('preferredName');
    expect(inferSemanticKey('Phone Type', 'phone_type', 'select')).toBe('phoneType');
    expect(inferSemanticKey('Username', 'username', 'text')).toBe('username');
    expect(inferSemanticKey('Date of Birth', 'dob', 'date')).toBe('birthday');
    expect(inferSemanticKey('Street Address', 'address1', 'text')).toBe('streetAddress');
    expect(inferSemanticKey('Postal Code', 'zip', 'text')).toBe('postalCode');
    expect(inferSemanticKey('Twitter URL', 'twitter', 'url')).toBe('twitterUrl');
    expect(inferSemanticKey('Behance', 'behance', 'url')).toBe('behanceUrl');
    expect(inferSemanticKey('Dribbble', 'dribbble', 'url')).toBe('dribbbleUrl');
    expect(inferSemanticKey('Personal Website', 'website', 'url')).toBe('portfolioUrl');
    expect(inferSemanticKey('Highest Degree', 'degree', 'text')).toBe('highestDegree');
    expect(inferSemanticKey('Expected Graduation Date', 'grad', 'text')).toBe('graduationDate');
    expect(inferSemanticKey('How did you hear about us?', 'source', 'select')).toBe('defaultSource');
    expect(inferSemanticKey('Referred By', 'ref', 'text')).toBe('referredBy');
    expect(inferSemanticKey("Today's Date", 'date_signed', 'date')).toBe('currentDate');
    expect(inferSemanticKey('Are you authorized to work in the US?', 'us_auth', 'radio')).toBe('workAuthUS');
    expect(inferSemanticKey('Authorized to work in Canada?', 'ca_auth', 'radio')).toBe('workAuthCanada');
    expect(inferSemanticKey('Hispanic or Latino', 'hispanic', 'select')).toBe('eeoHispanic');
    expect(inferSemanticKey('Veteran Status', 'vet', 'select')).toBe('eeoVeteran');
    expect(inferSemanticKey('Gender Identity', 'gender', 'select')).toBe('eeoGender');

    const profile = {
      id: 'p-ext',
      userId: 'u1',
      fullName: 'Arjun Mehta',
      email: 'arjun@example.com',
      location: 'Bengaluru, Karnataka, India',
      portfolioUrl: 'https://arjun.dev',
      skills: [{ name: 'TypeScript' }, { name: 'PostgreSQL' }],
      educations: [{ institution: 'NIT', degree: 'B.Tech', endDate: '2026-05' }],
      isDefault: true,
      preferences: {
        personal: { middleName: 'Kumar', preferredName: 'Arj', phoneType: 'Mobile' as const, username: 'arjun_dev', birthday: '2004-03-14' },
        address: { streetAddress: '12 MG Road', city: 'Bengaluru', state: 'Karnataka', country: 'India', postalCode: '560001' },
        links: { twitterUrl: 'https://x.com/arjun', behanceUrl: 'https://behance.net/arjun', dribbbleUrl: 'https://dribbble.com/arjun', otherWebsites: ['https://blog.arjun.dev'] },
        screening: { authorizedToWorkUS: 'no' as const, authorizedToWorkCanada: 'yes' as const, eeoDefault: 'decline' as const },
        eeo: { gender: 'Male', hispanic: 'no' as const },
        other: { languages: ['English', 'Hindi'], defaultSource: 'LinkedIn', referredBy: 'Priya' },
        autofillDisabledFields: ['birthday', 'twitterUrl'],
      },
    };

    expect(mapSemanticValue('fullName', profile)).toBe('Arjun Mehta');
    expect(mapSemanticValue('middleName', profile)).toBe('Kumar');
    expect(mapSemanticValue('postalCode', profile)).toBe('560001');
    expect(mapSemanticValue('behanceUrl', profile)).toBe('https://behance.net/arjun');
    expect(mapSemanticValue('workAuthUS', profile)).toBe('No');
    expect(mapSemanticValue('workAuthCanada', profile)).toBe('Yes');
    expect(mapSemanticValue('skills', profile)).toBe('TypeScript, PostgreSQL');
    expect(mapSemanticValue('languages', profile)).toBe('English, Hindi');
    expect(mapSemanticValue('defaultSource', profile)).toBe('LinkedIn');
    expect(mapSemanticValue('referredBy', profile)).toBe('Priya');
    expect(mapSemanticValue('currentDate', profile)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // EEO defaults to decline even if values exist unless eeoDefault === 'answer'
    expect(mapSemanticValue('eeoGender', profile)).toBe('Prefer not to say');
    expect(mapSemanticValue('eeoGender', { ...profile, preferences: { ...profile.preferences, screening: { ...profile.preferences.screening, eeoDefault: 'answer' } } })).toBe('Male');
    // Disabled toggles skip autofilling cleanly
    expect(mapSemanticValue('birthday', profile)).toBeUndefined();
    expect(mapSemanticValue('twitterUrl', profile)).toBeUndefined();
  });

  it('classifies file inputs accurately and validates accepted formats before uploading', () => {
    expect(inferSemanticKey('Upload Resume / CV', 'resume', 'file')).toBe('resume');
    expect(inferSemanticKey('Cover Letter PDF', 'cover', 'file')).toBe('coverLetter');
    expect(inferSemanticKey('Upload your covering letter', 'doc', 'file')).toBe('coverLetter');
    expect(inferSemanticKey('Passport Size Photo', 'photo', 'file')).toBeUndefined();
    expect(inferSemanticKey('Aadhaar / ID Proof', 'id', 'file')).toBeUndefined();
    expect(inferSemanticKey('Additional Documents', 'extra', 'file')).toBeUndefined();
    expect(inferSemanticKey('College Transcript / Marksheet', 'marks', 'file')).toBeUndefined();
    expect(inferSemanticKey('Intro Video', 'vid', 'file')).toBeUndefined();

    expect(checkFileAccept('.pdf,.doc,.docx', false).ok).toBe(true);
    expect(checkFileAccept('application/pdf', true).ok).toBe(false);
    expect(checkFileAccept('image/*', false)).toMatchObject({ ok: false });
    expect(checkFileAccept('image/png,.jpg', false).reason).toMatch(/image\/png/i);
    expect(checkFileAccept('', false).ok).toBe(true);
  });

  it('detects Google Forms Add file upload questions and warns honestly instead of silently skipping', async () => {
    const gf = getAdapterByPlatform('GOOGLE_FORMS')!;
    const makeBtn = (label: string) => {
      const attrs = new Map<string, string>();
      return {
        tagName: 'DIV',
        textContent: label,
        getAttribute: (a: string) => (a === 'role' ? 'button' : a === 'aria-label' ? label : attrs.get(a) ?? null),
        setAttribute: (a: string, v: string) => attrs.set(a, v),
      };
    };
    const makeItem = (headingText: string, btnLabel: string) => {
      const btn = makeBtn(btnLabel);
      return {
        setAttribute: () => undefined,
        querySelector: (sel: string) => {
          if (sel.includes('[role="heading"]')) return { textContent: headingText };
          if (sel.includes('[aria-label*="Required"')) return headingText.includes('*') ? {} : null;
          return null;
        },
        querySelectorAll: (sel: string) => {
          if (sel === 'button, [role="button"]') return [btn];
          return [];
        },
      };
    };
    const doc = {
      body: { innerHTML: '', textContent: '' },
      querySelector: () => null,
      querySelectorAll: (sel: string) => {
        if (sel === '[role="listitem"]') {
          return [
            makeItem('Upload your Resume *', 'Add file'),
            makeItem('Cover Letter (Optional)', 'Add file'),
            makeItem('Passport Photo', 'Add file'),
          ];
        }
        return [];
      },
    } as unknown as Document;

    const schema = await gf.detectForm(doc);
    expect(schema.fields).toHaveLength(3);
    expect(schema.fields.map((f) => [f.type, f.semanticKey])).toEqual([
      ['file', 'resume'],
      ['file', 'coverLetter'],
      ['file', undefined],
    ]);

    const res = await gf.fillApplication(
      { id: 'p1', userId: 'u1', fullName: 'Arjun', isDefault: true, skills: [] },
      { id: 'r1', userId: 'u1', fileName: 'Arjun_Resume.pdf', fileType: 'pdf', fileSize: 1000, parseStatus: 'COMPLETED', isDefault: true, createdAt: '', updatedAt: '' },
      {},
      doc,
      undefined,
      { coverLetter: { fileName: 'Cover_Letter_Acme.pdf', fileType: 'pdf', fileBase64: 'JVBERi0=' } },
    );
    expect(res.warnings[0]).toMatch(/Google Drive Picker/i);
    expect(res.details[0]).toMatchObject({ status: 'NEEDS_REVIEW', value: 'Arjun_Resume.pdf' });
    expect(res.details[1]).toMatchObject({ status: 'NEEDS_REVIEW', value: 'Cover_Letter_Acme.pdf' });
    expect(res.details[2]).toMatchObject({ status: 'NEEDS_REVIEW', value: '' });
  });

  it('refuses to stuff a resume PDF into non-resume or incompatible file inputs and guides cover letter uploads', () => {
    const fakePhotoInput = {
      tagName: 'INPUT',
      getAttribute: (a: string) => (a === 'type' ? 'file' : a === 'accept' ? 'image/*' : null),
    } as unknown as HTMLElement;
    const resume = { id: 'r1', userId: 'u1', fileName: 'Arjun.pdf', fileType: 'pdf', fileSize: 100, fileBase64: 'JVBERi0=', parseStatus: 'COMPLETED' as const, isDefault: true, createdAt: '', updatedAt: '' };
    expect(attachDocumentToInput(fakePhotoInput, undefined, 'Profile Photo', resume)).toMatchObject({
      status: 'review',
      value: '',
    });
    expect(attachDocumentToInput(fakePhotoInput, 'resume', 'Upload', resume)).toMatchObject({
      status: 'review',
      value: '',
    });
    expect(attachDocumentToInput(null, 'coverLetter', 'Cover Letter', resume)).toMatchObject({
      status: 'review',
      value: '',
    });
  });

  it('guards Google Forms auto-submit behind approval, required fields, uploads, and CAPTCHA checks', async () => {
    const gf = getAdapterByPlatform('GOOGLE_FORMS')!;
    expect(gf.supportsAutoSubmit).toBe(true);

    let clicked = false;
    let submitted = false;
    const submitBtn = {
      tagName: 'DIV',
      textContent: 'Submit',
      getAttribute: (a: string) => (a === 'role' ? 'button' : a === 'aria-label' ? 'Submit' : null),
      getBoundingClientRect: () => ({ width: 96, height: 36 }),
      scrollIntoView: () => undefined,
      dispatchEvent: () => true,
      click: () => {
        clicked = true;
        submitted = true;
      },
    };
    const makeDoc = (opts: { nameVal: string; hasResumeChip: boolean }) => {
      const cardName = {
        querySelector: (sel: string) => {
          if (sel.includes('[role="heading"]')) return { textContent: 'Full Name *' };
          if (sel.includes('input:not([type="hidden"])'))
            return { value: opts.nameVal, tagName: 'INPUT', getAttribute: () => 'text', setAttribute: () => undefined };
          return null;
        },
        querySelectorAll: () => [],
      };
      const cardResume = {
        querySelector: (sel: string) => {
          if (sel.includes('[role="heading"]')) return { textContent: 'Upload Resume *' };
          if (sel.includes('Remove') && opts.hasResumeChip) return {};
          return null;
        },
        querySelectorAll: (sel: string) =>
          sel === 'button, [role="button"]' && !opts.hasResumeChip
            ? [{ tagName: 'DIV', textContent: 'Add File', getAttribute: (a: string) => (a === 'role' ? 'button' : null), setAttribute: () => undefined }]
            : [],
      };
      return {
        location: { href: submitted ? 'https://docs.google.com/forms/d/e/1/formResponse' : 'https://docs.google.com/forms/d/e/1/viewform' },
        body: { innerHTML: '', textContent: submitted ? 'Your response has been recorded.' : '' },
        querySelector: () => null,
        querySelectorAll: (sel: string) => {
          if (sel === '[role="listitem"]') return [cardName, cardResume];
          if (sel === 'div[role="button"], button, span[role="button"]') return submitted ? [] : [submitBtn];
          return [];
        },
      } as unknown as Document;
    };

    // Blocks when required resume isn't uploaded
    const blocked = await gf.submitApplication('RESTRICTED_AUTOMATION', true, makeDoc({ nameVal: 'Arjun', hasResumeChip: false }));
    expect(blocked.status).toBe('BLOCKED');
    expect(clicked).toBe(false);

    // Blocks in APPROVAL mode even when valid
    const staged = await gf.submitApplication('APPROVAL', true, makeDoc({ nameVal: 'Arjun', hasResumeChip: true }));
    expect(staged.status).toBe('AWAITING_APPROVAL');
    expect(clicked).toBe(false);

    // Submits cleanly in RESTRICTED_AUTOMATION with explicit approval and all required fields complete
    const res = await gf.submitApplication('RESTRICTED_AUTOMATION', true, makeDoc({ nameVal: 'Arjun', hasResumeChip: true }));
    expect(res.submitted).toBe(true);
    expect(res.status).toBe('SUBMITTED');
    expect(clicked).toBe(true);
  });

  it('ignores invisible reCAPTCHA scripts/badges on Keka forms while still flagging visible CAPTCHA widgets', async () => {
    const keka = getAdapterByPlatform('KEKA')!;

    const invisibleBadge = {
      getAttribute: (a: string) =>
        a === 'class' ? 'g-recaptcha grecaptcha-badge' : a === 'data-size' ? 'invisible' : null,
      closest: () => ({}),
    };
    const invisibleIframe = {
      getAttribute: (a: string) => (a === 'src' ? 'https://www.google.com/recaptcha/api2/anchor?size=invisible' : null),
      closest: () => null,
    };
    const visibleCaptchaInput = {
      getAttribute: (a: string) => (a === 'name' ? 'captchaCode' : a === 'type' ? 'text' : null),
      closest: () => null,
      checkVisibility: () => true,
    };

    const makeKekaDoc = (nodes: unknown[]) => ({
      body: {
        innerHTML: '<script>/* g-recaptcha h-captcha cf-turnstile */</script>',
        innerText: 'First Name',
        querySelector: () => null,
        querySelectorAll: () => [],
      },
      querySelector: () => null,
      querySelectorAll: (sel: string) => {
        if (sel.includes('recaptcha/api2/anchor')) return nodes;
        return [];
      },
    }) as unknown as Document;

    // Invisible scripts/badges must NOT block autofilling Keka's 26 fields
    expect((await keka.detectForm(makeKekaDoc([invisibleBadge, invisibleIframe]))).hasCaptcha).toBe(false);
    // Real visible CAPTCHA challenge MUST still be flagged so Next/Submit pauses for the user
    expect((await keka.detectForm(makeKekaDoc([visibleCaptchaInput]))).hasCaptcha).toBe(true);
  });

  it('uploads the resume before filling fields, preserves resume-parsed values, and fills only remaining empty fields', async () => {
    const adapter = getAdapterByPlatform('KEKA')!;
    const events: string[] = [];

    const makeTextEl = (id: string, label: string, initialValue = '') => {
      const attrs = new Map<string, string>([['id', id], ['type', 'text'], ['name', id]]);
      const el: Record<string, unknown> = {
        tagName: 'INPUT',
        type: 'text',
        value: initialValue,
        isConnected: true,
        getAttribute: (a: string) => attrs.get(a) ?? null,
        setAttribute: (a: string, v: string) => {
          attrs.set(a, v);
        },
        hasAttribute: (a: string) => attrs.has(a),
        closest: () => null,
        dispatchEvent: () => true,
        focus: () => undefined,
        blur: () => undefined,
      };
      // Track writes to verify resume-parsed values are never overwritten
      Object.defineProperty(el, 'value', {
        get: () => initialValue,
        set: (v: string) => {
          events.push(`set:${id}=${v}`);
          initialValue = v;
        },
      });
      return { el, label };
    };

    const nameField = makeTextEl('firstName', 'First Name');
    const githubField = makeTextEl('github', 'GitHub URL');

    // Resume sits AFTER text inputs in DOM order, yet MUST upload FIRST.
    const fileAttrs = new Map<string, string>([['id', 'resume'], ['type', 'file'], ['name', 'resume']]);
    const fileEl: Record<string, unknown> = {
      tagName: 'INPUT',
      type: 'file',
      files: [],
      isConnected: true,
      getAttribute: (a: string) => fileAttrs.get(a) ?? null,
      setAttribute: (a: string, v: string) => {
        fileAttrs.set(a, v);
      },
      hasAttribute: (a: string) => fileAttrs.has(a),
      closest: () => null,
      dispatchEvent: (ev: { type?: string }) => {
        if (ev?.type === 'change') {
          events.push('upload:resume');
          // Simulate ATS resume parser auto-populating First Name!
          (nameField.el as { value: string }).value = 'ParsedFirstName';
        }
        return true;
      },
    };
    const origDT = (globalThis as { DataTransfer?: unknown }).DataTransfer;
    const origFile = (globalThis as { File?: unknown }).File;
    (globalThis as { File?: unknown }).File = class {
      name: string;
      type: string;
      constructor(_b: unknown[], n: string, opts?: { type?: string }) {
        this.name = n;
        this.type = opts?.type || '';
      }
    };
    (globalThis as { DataTransfer?: unknown }).DataTransfer = class {
      private list: unknown[] = [];
      items = { add: (f: unknown) => this.list.push(f) };
      get files() {
        return this.list;
      }
    };

    try {
      const form = {
        getAttribute: () => null,
        querySelectorAll: (sel: string) => {
          if (sel.includes('input')) return [nameField.el, githubField.el, fileEl];
          return [];
        },
      };
      const doc = {
        defaultView: {},
        body: { innerHTML: '', innerText: 'First Name GitHub URL Resume', querySelector: () => null, querySelectorAll: () => [] },
        querySelector: (sel: string) => {
          if (sel === 'label[for="firstName"]') return { textContent: nameField.label };
          if (sel === 'label[for="github"]') return { textContent: githubField.label };
          if (sel === 'label[for="resume"]') return { textContent: 'Upload Resume' };
          return null;
        },
        querySelectorAll: (sel: string) => {
          if (sel === 'form') return [form];
          if (sel.includes('input')) return [nameField.el, githubField.el, fileEl];
          return [];
        },
      } as unknown as Document;

      const res = await adapter.fillApplication(
        {
          id: 'p1',
          userId: 'u1',
          fullName: 'ProfileFirstName Last',
          githubUrl: 'https://github.com/shivam',
          isDefault: true,
          skills: [],
        },
        {
          id: 'r1',
          userId: 'u1',
          fileName: 'Shivam.pdf',
          fileType: 'pdf',
          fileSize: 100,
          fileBase64: 'JVBERi0=',
          parseStatus: 'COMPLETED',
          isDefault: true,
          createdAt: '',
          updatedAt: '',
        },
        {},
        doc,
      );

      // Upload MUST fire before any field fills
      expect(events[0]).toBe('upload:resume');
      // Resume-parsed First Name MUST be preserved (never overwritten by ProfileFirstName!)
      expect((nameField.el as { value: string }).value).toBe('ParsedFirstName');
      expect(res.details.find((d) => d.fieldId === 'firstName')).toMatchObject({
        status: 'FILLED',
        value: 'ParsedFirstName',
        reason: 'Already filled in on the page; kept as it is.',
      });
      // Empty GitHub field MUST be added from profile
      expect((githubField.el as { value: string }).value).toBe('https://github.com/shivam');
    } finally {
      (globalThis as { DataTransfer?: unknown }).DataTransfer = origDT;
      (globalThis as { File?: unknown }).File = origFile;
    }
  });

  it('skips single-line skills autocomplete when chips already exist and avoids uploading resume into a second file input', async () => {
    const keka = getAdapterByPlatform('KEKA')!;
    let skillsWrites = 0;

    const skillsWrapper = {
      querySelectorAll: (sel: string) => {
        if (sel.includes('chip')) return [{}]; // existing parsed skill chip!
        return [];
      },
    };
    const skillsEl: Record<string, unknown> = {
      tagName: 'INPUT',
      type: 'text',
      isConnected: true,
      parentElement: skillsWrapper,
      getAttribute: (a: string) => (a === 'id' ? 'skills' : a === 'type' ? 'text' : a === 'name' ? 'skills' : null),
      setAttribute: () => undefined,
      hasAttribute: () => false,
      closest: () => null,
      dispatchEvent: () => true,
    };
    Object.defineProperty(skillsEl, 'value', {
      get: () => '',
      set: () => {
        skillsWrites += 1;
      },
    });

    const mkFile = (id: string) => {
      const attrs = new Map<string, string>([['id', id], ['type', 'file'], ['name', id]]);
      return {
        tagName: 'INPUT',
        type: 'file',
        files: [] as unknown[],
        isConnected: true,
        getAttribute: (a: string) => attrs.get(a) ?? null,
        setAttribute: (a: string, v: string) => attrs.set(a, v),
        hasAttribute: (a: string) => attrs.has(a),
        closest: () => null,
        dispatchEvent: () => true,
      };
    };
    const file1 = mkFile('resume1');
    const file2 = mkFile('resume2');

    const origDT = (globalThis as { DataTransfer?: unknown }).DataTransfer;
    const origFile = (globalThis as { File?: unknown }).File;
    (globalThis as { File?: unknown }).File = class { constructor(public _b: unknown[], public name: string) {} };
    (globalThis as { DataTransfer?: unknown }).DataTransfer = class {
      private list: unknown[] = [];
      items = { add: (f: unknown) => this.list.push(f) };
      get files() { return this.list; }
    };

    try {
      const form = { getAttribute: () => null, querySelectorAll: (sel: string) => (sel.includes('input') ? [file1, file2, skillsEl] : []) };
      const doc = {
        body: { innerHTML: '', innerText: 'Resume Skills', querySelector: () => null, querySelectorAll: () => [] },
        querySelector: (sel: string) => (sel === 'label[for="skills"]' ? { textContent: 'Skills' } : null),
        querySelectorAll: (sel: string) => (sel === 'form' ? [form] : sel.includes('input') ? [file1, file2, skillsEl] : []),
      } as unknown as Document;

      const res = await keka.fillApplication(
        { id: 'p1', userId: 'u1', fullName: 'Shivam Tiwari', isDefault: true, skills: [{ name: 'React' }, { name: 'Node' }] },
        { id: 'r1', userId: 'u1', fileName: 'Shivam.pdf', fileType: 'pdf', fileSize: 100, fileBase64: 'JVBERi0=', parseStatus: 'COMPLETED', isDefault: true, createdAt: '', updatedAt: '' },
        {},
        doc,
      );

      expect(skillsWrites).toBe(0);
      expect(file1.files.length).toBe(1);
      expect(file2.files.length).toBe(0);
      expect(res.details.find((d) => d.fieldId === 'resume2')?.status).toBe('NEEDS_REVIEW');
    } finally {
      (globalThis as { DataTransfer?: unknown }).DataTransfer = origDT;
      (globalThis as { File?: unknown }).File = origFile;
    }
  });

  it('matches preferred locations from available dropdown options using city aliases and asks AI when no alias matches', async () => {
    const keka = getAdapterByPlatform('KEKA')!;

    const makeSelect = (id: string, optTexts: string[]) => {
      const attrs = new Map<string, string>([['id', id], ['name', id]]);
      const opts = optTexts.map((t) => ({ value: t, text: t, defaultSelected: false }));
      const el: Record<string, unknown> = {
        tagName: 'SELECT',
        options: opts,
        selectedIndex: 0,
        value: '',
        isConnected: true,
        getAttribute: (a: string) => attrs.get(a) ?? null,
        setAttribute: (a: string, v: string) => attrs.set(a, v),
        hasAttribute: (a: string) => attrs.has(a),
        closest: () => null,
        dispatchEvent: () => true,
      };
      return el;
    };
    const origHTMLSelect = (globalThis as { HTMLSelectElement?: unknown }).HTMLSelectElement;
    (globalThis as { HTMLSelectElement?: unknown }).HTMLSelectElement = class {};
    const origProto = (globalThis as unknown as { HTMLSelectElement: { prototype: Record<string, unknown> } }).HTMLSelectElement.prototype;
    Object.defineProperty(origProto, 'value', {
      configurable: true,
      set(this: { value: string; selectedIndex: number; options: Array<{ value: string }> }, v: string) {
        Object.defineProperty(this, 'value', { value: v, writable: true, configurable: true });
        this.selectedIndex = Math.max(0, this.options.findIndex((o) => o.value === v));
      },
    });

    try {
      const selAlias = makeSelect('preferredLocation', ['Select location', 'Mumbai', 'Pune', 'Bangalore (HQ)']);
      const selAi = makeSelect('officeLocation', ['Select office', 'Chennai Office', 'Kochi Office']);
      const form = { getAttribute: () => null, querySelectorAll: (sel: string) => (sel.includes('select') ? [selAlias, selAi] : []) };
      const doc = {
        body: { innerHTML: '', innerText: 'Preferred Location Office Location', querySelector: () => null, querySelectorAll: () => [] },
        querySelector: (sel: string) => {
          if (sel === 'label[for="preferredLocation"]') return { textContent: 'Preferred Location' };
          if (sel === 'label[for="officeLocation"]') return { textContent: 'Preferred Office Location' };
          return null;
        },
        querySelectorAll: (sel: string) => (sel === 'form' ? [form] : sel.includes('select') ? [selAlias, selAi] : []),
      } as unknown as Document;

      const askedOptions: string[][] = [];
      const res = await keka.fillApplication(
        {
          id: 'p1',
          userId: 'u1',
          fullName: 'Shivam Tiwari',
          location: 'Bengaluru, India',
          isDefault: true,
          skills: [],
          preferences: {
            preferredJobLocations: ['Delhi', 'Bengaluru', 'Noida'],
          },
        },
        null,
        {},
        doc,
        async (_label, _wanted, opts) => {
          askedOptions.push(opts);
          return 'Chennai Office';
        },
      );

      expect(res.details.find((d) => d.fieldId === 'preferredLocation')?.value).toBe('Bangalore (HQ)');
      expect(askedOptions[0]).toEqual(['Chennai Office', 'Kochi Office']);
      expect(res.details.find((d) => d.fieldId === 'officeLocation')?.value).toBe('Chennai Office');

      // When profile has no value for a non-EEO/non-consent select but resume + onResolveOption are present,
      // Phase 3 still asks AI to pick from the available options using the resume.
      const selResumeOnly = makeSelect('specialization', ['Select branch', 'Mechanical', 'Computer Science']);
      const doc2 = {
        body: { innerHTML: '', innerText: 'Specialization', querySelector: () => null, querySelectorAll: () => [] },
        querySelector: (sel: string) =>
          sel === 'label[for="specialization"]' ? { textContent: 'Specialization' } : null,
        querySelectorAll: (sel: string) =>
          sel === 'form'
            ? [{ getAttribute: () => null, querySelectorAll: (s: string) => (s.includes('select') ? [selResumeOnly] : []) }]
            : sel.includes('select')
              ? [selResumeOnly]
              : [],
      } as unknown as Document;
      const resumeAskOpts: string[][] = [];
      const res2 = await keka.fillApplication(
        { id: 'p1', userId: 'u1', fullName: 'Shivam Tiwari', isDefault: true, skills: [] },
        { id: 'r1', userId: 'u1', fileName: 'Shivam.pdf', fileType: 'pdf', fileSize: 100, parseStatus: 'COMPLETED', isDefault: true, createdAt: '', updatedAt: '' },
        {},
        doc2,
        async (_label, wanted, opts) => {
          resumeAskOpts.push(opts);
          expect(wanted).toBe('');
          return 'Computer Science';
        },
      );
      expect(resumeAskOpts[0]).toEqual(['Mechanical', 'Computer Science']);
      expect(res2.details.find((d) => d.fieldId === 'specialization')?.value).toBe('Computer Science');
    } finally {
      (globalThis as { HTMLSelectElement?: unknown }).HTMLSelectElement = origHTMLSelect;
    }
  });
});
