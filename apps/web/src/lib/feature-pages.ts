import { EMAIL_DOMAIN_SEARCH_UNITS, PLAN_LIMITS, PRICING_CATALOG, type PlanLimits } from '@applypilot/config';
import type { FeatureSlug } from './feature-links';

/**
 * Copy for the public /features pages. Each page answers one search intent, and every claim has to match what the
 * product does today. Limits and prices come from the config package, so they cannot drift from what the API enforces.
 */

export type LimitKey = 'autofills' | 'tailoredResumesPerDay' | 'aiEmailsPerDay' | 'linkedinMessagesPerDay' | 'emailChecksPerDay';

export interface FeaturePage {
  slug: FeatureSlug;
  /** Page title, without the brand suffix. */
  title: string;
  description: string;
  h1: string;
  /** A direct answer that makes sense when quoted on its own. */
  answer: string;
  /** What the free plan gives for this feature. */
  free: string;
  /** Which plan limit the free vs paid table shows. */
  limit?: LimitKey;
  sections: Array<{ heading: string; body?: string[]; list?: string[]; sample?: string }>;
  steps: { heading: string; items: string[] };
  faq: Array<{ q: string; a: string }>;
  related: FeatureSlug[];
}

const FREE = PLAN_LIMITS.FREE;
const STARTER = PLAN_LIMITS.STARTER;
const starterPrice = PRICING_CATALOG.find((p) => p.planCode === 'STARTER')!.monthlyInr;
const plural = (n: number | null, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

const freeAutofills = `The Free plan includes ${FREE.autofills} autofills in total. Add your own AI key (Gemini, for example) and autofills have no limit, still at ₹0.`;

/** Plan limit as text, for example "49 a day". */
export function limitText(limits: PlanLimits, key: LimitKey): string {
  const n = limits[key];
  if (n === null) return 'Unlimited';
  if (n === 0) return 'Not included';
  return `${n} ${key === 'autofills' && limits.autofillPeriod === 'total' ? 'in total' : 'a day'}`;
}

export const LIMIT_LABEL: Record<LimitKey, string> = {
  autofills: 'Autofills',
  tailoredResumesPerDay: 'Tailored resumes',
  aiEmailsPerDay: 'AI emails',
  linkedinMessagesPerDay: 'LinkedIn messages',
  emailChecksPerDay: 'Email checks',
};

export const FEATURE_PAGES: FeaturePage[] = [
  {
    slug: 'free-auto-apply-jobs',
    title: 'Free Auto Apply for Jobs in Chrome',
    description: 'Auto apply to jobs for free with a Chrome extension that queues openings, fills each form and attaches your resume. You review before it is sent.',
    h1: 'Free auto apply for jobs, in your own Chrome',
    answer:
      'JobSpirit is a Chrome extension and web app that auto applies to jobs by queueing openings, opening each one in your own browser, filling the form from your profile and attaching your resume. You review and submit. It is free to start and works on 1,000+ company career pages and job portals.',
    free: freeAutofills,
    limit: 'autofills',
    sections: [
      {
        heading: 'What auto apply does for you',
        list: [
          'Works through a queue of jobs, one after another, in tabs you can see.',
          'Fills contact details, education, experience, links and screening questions across multi-step forms.',
          'Attaches the resume you chose, or one tailored to that job.',
          'Writes open answers such as “Why this company?” from your real experience.',
          'Marks each application as filled, applied or waiting for you, with the fields it could not complete.',
        ],
      },
      {
        heading: 'Does it submit without you?',
        body: [
          'By default, no. It fills the form and stops so you can read it. Automatic submit exists only for Greenhouse and Lever, only after you turn it on, and only when no required field is missing.',
          'If a site shows a reCAPTCHA or similar check, JobSpirit fills the rest and leaves that step for you.',
        ],
      },
      {
        heading: 'Why not just apply to everything?',
        body: [
          'Sending the same resume to hundreds of openings mostly earns silence. JobSpirit shows a match score first, with the skills you have and the ones you are missing, so the queue holds jobs you could actually get.',
        ],
      },
    ],
    steps: {
      heading: 'How to auto apply to jobs for free',
      items: [
        'Create a free account and upload your resume as a PDF or DOCX.',
        'Set your screening answers once: visa, notice period, salary and relocation.',
        'Add the Chrome extension and sign in.',
        'Queue jobs from the job board, startup boards or a pasted link.',
        'Start the queue, check each filled form and press submit.',
      ],
    },
    faq: [
      { q: 'Is JobSpirit auto apply really free?', a: `Yes, with limits. ${freeAutofills} Paid plans start at ₹${starterPrice} a month.` },
      { q: 'Which sites can it auto apply on?', a: 'Greenhouse, Lever, Ashby, Workday, SmartRecruiters, Workable, iCIMS, LinkedIn, Indeed, Wellfound, Naukri, Internshala and others. On a site it does not know, it still tries and lists the fields left for you.' },
      { q: 'Does it need my job-site passwords?', a: 'No. It works inside the Chrome where you are already signed in, and does not read or store job-site passwords.' },
    ],
    related: ['linkedin-auto-apply', 'job-application-autofill', 'startup-job-boards'],
  },
  {
    slug: 'linkedin-auto-apply',
    title: 'LinkedIn Auto Apply: Fill Easy Apply Free',
    description: 'Fill LinkedIn Easy Apply forms for free. JobSpirit answers each step from your profile, attaches your resume and leaves the final submit to you.',
    h1: 'LinkedIn auto apply that leaves submit to you',
    answer:
      'JobSpirit fills LinkedIn Easy Apply forms from your saved profile, step by step, inside your own Chrome. It answers the screening questions, attaches your resume and stops at the end so you can review and submit. It does not submit LinkedIn applications for you.',
    free: freeAutofills,
    limit: 'autofills',
    sections: [
      {
        heading: 'What it fills in Easy Apply',
        list: [
          'Contact details and resume.',
          'Years of experience, notice period, salary and location questions.',
          'Work authorisation and visa answers, taken from what you saved and never guessed.',
          'Short written answers, drafted from your resume.',
        ],
      },
      {
        heading: 'Is LinkedIn auto apply safe for your account?',
        body: [
          'LinkedIn’s rules restrict automation tools, and accounts that send large numbers of applications by bot can be limited. No tool can promise zero risk.',
          'JobSpirit is built as an assistant, not a bot: it fills the form in front of you, does not try to bypass LinkedIn’s checks, and you press submit. Keep the volume to jobs you have actually read.',
        ],
      },
      {
        heading: 'When the job is not Easy Apply',
        body: ['Many LinkedIn jobs send you to the company’s own site. JobSpirit fills those forms too, including Workday, Greenhouse, Lever and Ashby.'],
      },
    ],
    steps: {
      heading: 'How to fill Easy Apply with JobSpirit',
      items: [
        'Sign in to LinkedIn and to the JobSpirit extension in the same Chrome.',
        'Open a job. The badge on the page shows your match score.',
        'Click Easy Apply, then autofill from the extension.',
        'Read each answer, correct anything you want, and submit on LinkedIn.',
      ],
    },
    faq: [
      { q: 'Can I auto apply on LinkedIn for free?', a: `Yes. ${freeAutofills}` },
      { q: 'Do I need LinkedIn Premium?', a: 'No. Easy Apply works on a normal LinkedIn account, and so does JobSpirit.' },
      { q: 'Will it apply to hundreds of LinkedIn jobs overnight?', a: 'No. LinkedIn applications always wait for your review, so you stay in control of what is sent in your name.' },
    ],
    related: ['linkedin-message-to-recruiter', 'free-auto-apply-jobs', 'ats-score-checker'],
  },
  {
    slug: 'naukri-internshala-autofill',
    title: 'Naukri & Internshala Autofill for Freshers',
    description: 'Fill Naukri, Internshala, Foundit and Unstop applications faster. Free Chrome autofill for freshers and interns in India, with your review.',
    h1: 'Autofill for Naukri, Internshala and Indian job portals',
    answer:
      'JobSpirit fills application forms on Indian job portals such as Naukri, Internshala, Foundit and Unstop, and on company pages run by Darwinbox, Keka and Zoho Recruit. It uses your saved profile, answers notice period, CTC and availability questions the way you set them, and waits for you to submit.',
    free: freeAutofills,
    limit: 'autofills',
    sections: [
      {
        heading: 'Made for how hiring works in India',
        list: [
          'Current CTC, expected CTC and notice period saved once and reused.',
          'Internship and fresher filters for 0 to 1 year roles.',
          'CGPA, batch, branch and backlog checked against the posting, where the posting states them.',
          `Prices in rupees. Paid plans start at ₹${starterPrice} a month.`,
        ],
      },
      {
        heading: 'Better answers to “Why should you be hired?”',
        body: [
          'Internshala and many campus forms ask open questions. JobSpirit drafts the answer from your projects and coursework, in your tone, and leaves out anything your resume does not support. Edit it, approve it, and it goes in your answer bank for next time.',
        ],
      },
    ],
    steps: {
      heading: 'How to apply faster on Naukri and Internshala',
      items: [
        'Upload your resume and fill in education, CGPA and batch year.',
        'Save your notice period, CTC or stipend expectation and preferred cities.',
        'Open a job on the portal while signed in, and start autofill from the extension.',
        'Check the answers and submit.',
      ],
    },
    faq: [
      { q: 'Is there a free autofill for Naukri?', a: `Yes. ${freeAutofills}` },
      { q: 'Is it useful for freshers without experience?', a: 'Yes. Drafts use projects, internships, coursework and achievements when there is no work history. It is built not to invent experience for you.' },
      { q: 'Does it work with Google Forms from placement cells?', a: 'Yes. It reads the questions, choices and checkboxes in a Google Form and fills them from your profile.' },
    ],
    related: ['free-auto-apply-jobs', 'ai-resume-tailor', 'startup-job-boards'],
  },
  {
    slug: 'job-application-autofill',
    title: 'Job Application Autofill Chrome Extension',
    description: 'A free Chrome extension that autofills job applications on Workday, Greenhouse, Lever, Ashby, iCIMS and 1,000+ company career pages.',
    h1: 'Job application autofill for Workday, Greenhouse and more',
    answer:
      'JobSpirit is a Chrome extension that autofills job applications. It reads the labels on the form, matches them to your saved profile, uploads your resume and fills multi-step applications on Workday, Greenhouse, Lever, Ashby, iCIMS, SmartRecruiters and 1,000+ company career pages.',
    free: freeAutofills,
    limit: 'autofills',
    sections: [
      {
        heading: 'Supported application systems',
        list: [
          'Greenhouse, Lever, Ashby, Workday, SmartRecruiters, Workable.',
          'iCIMS, Taleo, Jobvite, BambooHR, Rippling, Recruitee.',
          'Darwinbox, Keka, Zoho Recruit and Google Forms.',
          'Other company career pages, using the labels on the form.',
        ],
      },
      {
        heading: 'How it differs from Chrome’s own autofill',
        body: [
          'Chrome’s built-in autofill knows your name, address and phone. A job application also asks for work history, degrees, visa status, notice period and written answers. JobSpirit fills those from your resume and saved answers.',
          'Fields it cannot answer from your profile are left blank and listed, so nothing is guessed.',
        ],
      },
    ],
    steps: {
      heading: 'How to autofill a job application',
      items: [
        'Upload your resume and check the profile it creates.',
        'Open the application page in Chrome.',
        'Open the JobSpirit side panel and choose autofill.',
        'Review the filled fields, complete what is left and submit.',
      ],
    },
    faq: [
      { q: 'Does it autofill Workday applications?', a: 'Yes. It fills Workday’s steps in your signed-in session. You move through the review page and submit yourself.' },
      { q: 'What does the autofill cost?', a: `${freeAutofills} Starter gives ${limitText(STARTER, 'autofills')} for ₹${starterPrice} a month.` },
      { q: 'Does it work in Firefox or Safari?', a: 'The extension is built for Google Chrome. The web app works in any modern browser.' },
    ],
    related: ['free-auto-apply-jobs', 'naukri-internshala-autofill', 'ai-resume-tailor'],
  },
  {
    slug: 'startup-job-boards',
    title: 'Search 12 Startup & VC Job Boards at Once',
    description: 'Search YC Work at a Startup, Wellfound, a16z, Sequoia, Peak XV, RemoteOK and more in one go, then queue the jobs you like to auto apply.',
    h1: 'Search 12 startup and VC job boards at once',
    answer:
      'JobSpirit searches 12 startup, venture capital and remote job boards from your own Chrome with one query. It opens each board, collects matching openings in one list and lets you queue them for autofill. The results are saved in your browser.',
    free: 'Searching the boards is part of the Free plan. Applying from the results uses your autofills.',
    sections: [
      {
        heading: 'Boards it searches',
        list: [
          'Startups: Wellfound and Y Combinator’s Work at a Startup.',
          'VC portfolios: a16z, Sequoia, Accel, Lightspeed, Peak XV, Entrepreneur First and Techstars.',
          'Remote: Himalayas, RemoteOK and We Work Remotely.',
          'Your own: add the link of any other board.',
        ],
      },
      {
        heading: 'Why look beyond LinkedIn?',
        body: [
          'Venture firms publish the openings of the companies they fund on their own boards. Checking each one by hand takes an evening, so many people never do.',
          'JobSpirit also has its own job board, where recruiters sign up with a company email and post roles directly.',
        ],
      },
    ],
    steps: {
      heading: 'How to search startup jobs',
      items: [
        'Connect the Chrome extension.',
        'Type a role, such as “frontend intern”, and a location if you want one.',
        'Pick the boards and start the search.',
        'Filter by internship, fresher or full-time, then queue the jobs you like.',
      ],
    },
    faq: [
      { q: 'Do I need accounts on these job boards?', a: 'Some boards, such as Wellfound, may ask you to sign in. JobSpirit tells you when that happens; sign in in the opened tab and search again.' },
      { q: 'Are the jobs up to date?', a: 'The search reads each board live at the moment you run it, so you see what the board is showing then.' },
      { q: 'Can I find internships?', a: 'Yes. You can filter the results for internships, fresher roles and full-time jobs.' },
    ],
    related: ['free-auto-apply-jobs', 'cold-email-for-jobs', 'linkedin-auto-apply'],
  },
  {
    slug: 'ai-resume-tailor',
    title: 'Free AI Resume Tailor for Each Job',
    description: 'Tailor your resume to a job description for free. See the reason for every change, keep only true claims and export an ATS-safe PDF or DOCX.',
    h1: 'Tailor your resume to each job, truthfully',
    answer:
      'JobSpirit rewrites your resume for a specific job description. It brings the matching experience forward, uses the job’s keywords where your background supports them and gives a reason for each change. Claims it cannot find in your resume are removed. You export a PDF or DOCX.',
    free: `The Free plan includes ${plural(FREE.tailoredResumesPerDay, 'tailored resume')} a day, with up to ${FREE.regenerationsPerJob} rewrites for that job.`,
    limit: 'tailoredResumesPerDay',
    sections: [
      {
        heading: 'What changes, and what never does',
        list: [
          'Changes: bullet wording, order, summary and which skills are shown first.',
          'Never changes: employers, dates, degrees and numbers you did not provide.',
          'Missing skills are listed for you, not quietly added.',
        ],
      },
      {
        heading: 'Three ATS-safe templates',
        body: ['Classic, Compact and Modern keep real text that hiring software can read, and fit your content to one or two pages.'],
      },
    ],
    steps: {
      heading: 'How to tailor a resume to a job description',
      items: [
        'Upload your current resume.',
        'Open or paste the job.',
        'Generate the tailored version and read the reason beside each change.',
        'Edit what you like, compare the ATS score and export.',
      ],
    },
    faq: [
      { q: 'Is the resume tailor free?', a: `Yes: ${plural(FREE.tailoredResumesPerDay, 'tailored resume')} a day on the Free plan. Starter raises it to ${STARTER.tailoredResumesPerDay} a day for ₹${starterPrice} a month.` },
      { q: 'Will it add skills I do not have?', a: 'It is built not to. Each draft is checked against your resume, and claims without support are removed.' },
      { q: 'Should I tailor my resume for every job?', a: 'For jobs you care about, yes. Recruiters and hiring software both look for the terms in the posting, and tailoring puts your relevant work where they look first.' },
    ],
    related: ['ats-score-checker', 'cover-letter-generator', 'free-auto-apply-jobs'],
  },
  {
    slug: 'ats-score-checker',
    title: 'ATS Score Checker With the Working Shown',
    description: 'Compare your resume with a job description and see an ATS score estimate for keywords, title, sections and format, with the gaps to fix.',
    h1: 'An ATS score checker that shows its working',
    answer:
      'JobSpirit estimates how well a resume fits a job description and shows how the score was reached: keywords, job title, sections and format. It lists matched and missing keywords, so you know what to fix. The score is an estimate, because employers’ systems do not share one public formula.',
    free: 'The ATS score and match score are part of the Free plan.',
    sections: [
      {
        heading: 'What the score looks at',
        list: [
          'Keywords from the job description that appear in your resume.',
          'How close your titles are to the role.',
          'Whether the expected sections are there.',
          'Formatting that software may fail to read.',
        ],
      },
      {
        heading: 'What is a good ATS score?',
        body: [
          'There is no universal pass mark. Employers use different systems, and in many of them a person still reads the resume. Use the score to compare two versions of your resume for the same job, not as a prediction of getting an interview.',
          'If a must-have skill is missing and you have it, add it with an example. If you do not have it, leave it out.',
        ],
      },
    ],
    steps: {
      heading: 'How to check your resume’s ATS score',
      items: [
        'Upload your resume as a PDF or DOCX.',
        'Choose the job you want to compare it with.',
        'Read the breakdown and the missing keywords.',
        'Tailor the resume and compare the score before and after.',
      ],
    },
    faq: [
      { q: 'Is the ATS score checker free?', a: 'Yes, the score is included in the Free plan. You need an account because the score is based on your saved resume.' },
      { q: 'Is it the same score an employer sees?', a: 'No. It is an estimate made by JobSpirit. Employers’ systems work differently from each other and do not publish their formulas.' },
      { q: 'What is the difference between ATS score and match score?', a: 'The ATS score is about your resume document. The match score is about the job: skills, role, experience, location, freshness, employment type and pay.' },
    ],
    related: ['ai-resume-tailor', 'cover-letter-generator', 'linkedin-auto-apply'],
  },
  {
    slug: 'cover-letter-generator',
    title: 'Free AI Cover Letter Generator',
    description: 'Write a cover letter for one job at one company, based on your real experience and your own writing voice. Full and short versions.',
    h1: 'Cover letters written for one job, in your voice',
    answer:
      'JobSpirit writes a cover letter from two sources: the job description and your resume. You choose a full or short version and set your tone, and it avoids words you never use. Claims are checked against your resume before you see the draft.',
    free: 'Cover letters are included in the Free plan.',
    sections: [
      {
        heading: 'A structure that works',
        list: [
          'Opening: the role, and one specific reason you want it.',
          'Middle: one or two results that match what the job asks for.',
          'Close: a short, clear next step.',
        ],
      },
      {
        heading: 'Why AI cover letters often sound the same',
        body: [
          'Most are written from a job title alone, so they fill the space with praise. JobSpirit starts from your projects and results, follows your writing samples and leaves out phrases you have banned.',
        ],
      },
    ],
    steps: {
      heading: 'How to write a cover letter with JobSpirit',
      items: [
        'Upload your resume and, if you like, add a writing sample.',
        'Pick the job.',
        'Generate a full or short letter.',
        'Edit it until it sounds like you, then use it in your application.',
      ],
    },
    faq: [
      { q: 'Can I make a cover letter for free?', a: 'Yes. Cover letters are part of the Free plan.' },
      { q: 'How long should a cover letter be?', a: 'Half a page is usually enough: around 150 to 300 words. If the form gives you a small text box, use the short version.' },
      { q: 'Can freshers use it?', a: 'Yes. With no work history, it draws on projects, internships and coursework from your resume.' },
    ],
    related: ['ai-resume-tailor', 'cold-email-for-jobs', 'ats-score-checker'],
  },
  {
    slug: 'linkedin-message-to-recruiter',
    title: 'LinkedIn Message to Recruiter Generator',
    description: 'Write LinkedIn connection notes, referral requests and follow-ups to recruiters for free, based on your resume and the job. With examples.',
    h1: 'Write a LinkedIn message a recruiter will read',
    answer:
      'JobSpirit drafts LinkedIn messages to recruiters from your resume and the job you want: a first message, a referral request, a follow-up, a thank-you or a reply. It fits connection notes to LinkedIn’s character limit, places the text in the chat box and sends only when you press send.',
    free: `The Free plan includes ${plural(FREE.linkedinMessagesPerDay, 'LinkedIn message')} a day.`,
    limit: 'linkedinMessagesPerDay',
    sections: [
      {
        heading: 'Example: connection note',
        body: ['Short, specific, with one question. Replace the brackets.'],
        sample:
          'Hi [Name], I saw the [role] opening at [company]. I built [project] with [skill from the posting], which looks close to what the team needs. Is this role still open? Happy to share my resume.',
      },
      {
        heading: 'Example: asking for a referral',
        sample:
          'Hi [Name], I am applying for [role] at [company] and saw you work on [team]. My closest work is [one result]. If it looks relevant, would you be open to referring me? I can send the job link and a short summary to make it easy.',
      },
      {
        heading: 'What gets a reply',
        list: [
          'Name the exact role, so they can place you at once.',
          'Give one piece of evidence, not your whole resume.',
          'Ask one question that is easy to answer.',
          'Follow up once after about a week, then move on.',
        ],
      },
    ],
    steps: {
      heading: 'How to message a recruiter on LinkedIn',
      items: [
        'Open the recruiter’s profile or chat on LinkedIn.',
        'Open the JobSpirit extension and pick the type of message.',
        'Add the job or the post you are writing about.',
        'Edit the draft, insert it and press send.',
      ],
    },
    faq: [
      { q: 'Can I reach out to recruiters for free?', a: `Yes. JobSpirit drafts ${FREE.linkedinMessagesPerDay} LinkedIn messages a day on the Free plan. LinkedIn’s own limits on invitations still apply.` },
      { q: 'Does JobSpirit send bulk LinkedIn messages?', a: 'No. You write to one person at a time, and nothing is sent until you press send.' },
      { q: 'Does it read my LinkedIn chats?', a: 'Only the open chat, only when you ask for a reply and have agreed to it.' },
    ],
    related: ['cold-email-for-jobs', 'recruiter-email-finder', 'linkedin-auto-apply'],
  },
  {
    slug: 'cold-email-for-jobs',
    title: 'Cold Email for Jobs: Free AI Writer',
    description: 'Write a cold email for a job or referral from your resume and the job description, then send it from your own Gmail. Examples included.',
    h1: 'Cold email for a job, written and sent from your Gmail',
    answer:
      'JobSpirit writes cold emails to recruiters and hiring managers using your resume and the job description. You choose a first message, referral request, follow-up, thank-you or reply, edit the draft and send it from your own connected Gmail. You can send yourself a test first.',
    free: `The Free plan includes ${plural(FREE.aiEmailsPerDay, 'AI email')} a day.`,
    limit: 'aiEmailsPerDay',
    sections: [
      {
        heading: 'Example cold email for a job',
        body: ['Around 80 words is plenty. Replace the brackets.'],
        sample:
          'Subject: [Role] application: [your strongest relevant skill]\n\nHi [Name],\n\nI am applying for the [role] at [company]. In my last project I [what you did] and [result, with a real number if you have one], which is close to the [requirement] in your posting.\n\nMy resume is attached. Would you be the right person to talk to about this role, or could you point me to them?\n\nThanks,\n[Your name]',
      },
      {
        heading: 'Rules for cold emailing recruiters',
        list: [
          'Write to one person about one role.',
          'Put the role in the subject line.',
          'Lead with the evidence that fits the posting.',
          'Check the address first, because bounces hurt your sender reputation.',
          'Follow up once or twice, then stop.',
        ],
      },
      {
        heading: 'Not a bulk mail tool',
        body: ['JobSpirit warns you before you write to the same person twice and caps how many emails go out in a day, to protect your Gmail account. It is meant for a handful of good emails, not a mass campaign.'],
      },
    ],
    steps: {
      heading: 'How to cold email for a job',
      items: [
        'Choose the job, and find the recruiter or hiring manager.',
        'Generate the email, or start from your own template.',
        'Edit it and send yourself a test.',
        'Connect Gmail and send.',
      ],
    },
    faq: [
      { q: 'Can I send cold emails for free?', a: `Yes. The Free plan writes ${FREE.aiEmailsPerDay} AI emails a day, sent from your own Gmail. Starter gives ${STARTER.aiEmailsPerDay} a day for ₹${starterPrice} a month.` },
      { q: 'Can JobSpirit read my inbox?', a: 'No. It asks Google for permission to send email, not to read your inbox.' },
      { q: 'Should I email or message on LinkedIn?', a: 'Email gives you more room and lets you attach a resume. LinkedIn is easier when you do not have an address. Use one first, and the other for a follow-up.' },
    ],
    related: ['recruiter-email-finder', 'linkedin-message-to-recruiter', 'cover-letter-generator'],
  },
  {
    slug: 'recruiter-email-finder',
    title: 'Recruiter Email Finder and Checker',
    description: `Find public work emails by company domain and check that an address can receive mail before you write. Included in plans from ₹${starterPrice} a month.`,
    h1: 'Find a recruiter’s email, and check it works',
    answer: `JobSpirit looks up work emails for a company’s domain and checks whether an address can receive mail. The result says whether an email will be delivered, may be delivered or will bounce, and shows the evidence. This feature is in the paid plans, from ₹${starterPrice} a month.`,
    free: 'Email checks are not in the Free plan. Free users can still write AI emails and send them from Gmail to addresses they already have.',
    limit: 'emailChecksPerDay',
    sections: [
      {
        heading: 'What a check covers',
        list: [
          'Whether the address is written correctly.',
          'Whether the domain accepts mail (MX records).',
          'What the mail server says about the mailbox, where it answers.',
          'Catch-all, disposable, role-based and free addresses.',
        ],
      },
      {
        heading: 'Free ways to find a recruiter’s email',
        list: [
          'Read the job post to the end; some list a contact.',
          'Check the company’s careers or contact page.',
          'Look at the contact info on the recruiter’s LinkedIn profile.',
          'Ask someone at the company who the right person is.',
        ],
      },
      {
        heading: 'When a result says “cannot be sure”',
        body: ['Some companies accept mail for every address on their domain, so no checker can confirm a single mailbox. JobSpirit says so instead of showing a false “valid”.'],
      },
    ],
    steps: {
      heading: 'How to find and check a recruiter email',
      items: [
        'Enter the company’s domain, such as company.com.',
        'Pick the person closest to the role.',
        'Check the address.',
        'Write a short email about one specific job and send it from Gmail.',
      ],
    },
    faq: [
      { q: 'Is the recruiter email finder free?', a: `No. It starts with the Starter plan at ₹${starterPrice} a month, which includes ${STARTER.emailChecksPerDay} checks a day. A company domain search counts as ${EMAIL_DOMAIN_SEARCH_UNITS} checks.` },
      { q: 'How accurate is the check?', a: 'It depends on the company’s mail server. When the server gives a clear answer, so does JobSpirit. When it does not, the result says it is unconfirmed.' },
      { q: 'Is it all right to email a recruiter directly?', a: 'A short, relevant email about a real opening is normal in hiring. Use work addresses, do not send in bulk, and stop if someone asks you to.' },
    ],
    related: ['cold-email-for-jobs', 'linkedin-message-to-recruiter', 'startup-job-boards'],
  },
];

export const featurePage = (slug: string) => FEATURE_PAGES.find((p) => p.slug === slug);
