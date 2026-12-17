/**
 * Landing page content. Everything here describes something the product actually does today.
 * No customer counts, testimonials or invented performance numbers.
 */

export interface Feature {
  title: string;
  body: string;
  /** Where it lives in the product, shown as a small tag. */
  where?: 'Web app' | 'Chrome extension' | 'Web app + extension';
}

export interface FeatureGroup {
  id: string;
  title: string;
  intro: string;
  items: Feature[];
}

export const FEATURE_GROUPS: FeatureGroup[] = [
  {
    id: 'find',
    title: 'Find the right roles',
    intro: 'Company career pages, startup boards and links you paste, in one list.',
    items: [
      {
        title: 'Discover jobs',
        body: 'Paste a job link, or a company board on Greenhouse, Lever, Ashby, Workable or SmartRecruiters. ApplyJobs reads the role and keeps it in your list.',
        where: 'Web app',
      },
      {
        title: 'Startup and VC boards',
        body: 'Search Wellfound, Y Combinator Work at a Startup, Himalayas, Entrepreneur First, and the job boards of Sequoia, a16z, Accel, Peak XV, Lightspeed and Techstars, plus RemoteOK and We Work Remotely. It searches in your own Chrome, keeps only listings that match your search, and stores them in your browser.',
        where: 'Web app + extension',
      },
      {
        title: 'Job board',
        body: 'Roles posted directly by recruiters on ApplyJobs, each with the recruiter’s own application questions.',
        where: 'Web app',
      },
      {
        title: 'Match scores you can read',
        body: 'Each job is scored on skills (55%), experience (20%), location (15%) and work-type preference (10%). You see which skills you have and which are missing.',
        where: 'Web app',
      },
    ],
  },
  {
    id: 'prepare',
    title: 'Get your resume and writing ready',
    intro: 'One resume, reshaped for each job, using only what is true about you.',
    items: [
      {
        title: 'Resume reader',
        body: 'Upload a PDF or DOCX. AI pulls out your roles, dates, projects and skills, then checks the result against your resume text so nothing is invented.',
        where: 'Web app',
      },
      {
        title: 'Tailor for each job',
        body: 'Rewrites your bullets with the job’s own keywords, only where they are true for you. Every change comes with a reason, and you see an ATS estimate before and after.',
        where: 'Web app',
      },
      {
        title: 'ATS score with the working shown',
        body: 'Keyword match, title fit, sections, parseable format and content strength, each explained. It is an estimate: no ATS publishes its exact formula.',
        where: 'Web app',
      },
      {
        title: 'PDF and DOCX export',
        body: 'Three ATS-safe templates (classic, compact, modern), fitted to one or two pages. Names with accents print correctly.',
        where: 'Web app',
      },
      {
        title: 'Cover letters',
        body: 'A letter for one job at one company, full or short, in your voice. It names the company and role, and only uses your real experience. Edit it, then copy it or download PDF or DOCX.',
        where: 'Web app',
      },
      {
        title: 'Resume suggestions',
        body: 'Gaps against a job, bullet ideas, and project ideas. Numbers are left as placeholders for you to fill with real results.',
        where: 'Web app',
      },
      {
        title: 'Your writing voice',
        body: 'Pick a tone, add a short about-me, your signature, a few samples of your own writing and phrases you never use. Emails, letters and long answers follow it.',
        where: 'Web app',
      },
    ],
  },
  {
    id: 'apply',
    title: 'Fill the applications',
    intro: 'Stop retyping the same details into every form.',
    items: [
      {
        title: 'Autofill in Chrome',
        body: 'The extension fills application forms on 1,000+ company career pages and job portals, including multi-step forms and resume upload, using the profile and resume you chose.',
        where: 'Chrome extension',
      },
      {
        title: 'Auto-apply queue',
        body: 'Queue many jobs, choose a resume for each, and let the extension work through them in your browser while you do something else.',
        where: 'Web app + extension',
      },
      {
        title: 'Answers that match you',
        body: 'Sponsorship, work authorization, relocation, salary and notice period come from details you set once, so Yes/No questions are never guessed. Open questions such as “Why this company?” are written from your real experience, at the length the question asks for.',
        where: 'Web app + extension',
      },
      {
        title: 'Answer bank',
        body: 'Answers you approve are saved and used as a starting point the next time a similar question comes up.',
        where: 'Web app',
      },
      {
        title: 'Verification checks',
        body: 'Simple image captchas are read by AI and typed in. For reCAPTCHA and similar checks, ApplyJobs fills everything else and waits for you.',
        where: 'Chrome extension',
      },
      {
        title: 'You press submit',
        body: 'Forms are filled for your review. Automatic submit is limited to supported sites and only runs if you turn automation on.',
        where: 'Chrome extension',
      },
    ],
  },
  {
    id: 'reach',
    title: 'Reach the people hiring',
    intro: 'Messages that sound like you and mention things you have really done.',
    items: [
      {
        title: 'Recruiter outreach',
        body: 'Write a LinkedIn note or message, or send an email from your own Gmail. Choose first message, referral, follow-up, thank-you or reply. Subject lines come in three options.',
        where: 'Web app + extension',
      },
      {
        title: 'Your own email templates',
        body: 'Save your wording with {{company}} and {{role}} placeholders. ApplyJobs can fill in the names only, or improve the text, keep your structure and show exactly what it changed.',
        where: 'Web app',
      },
      {
        title: 'Email finder and checker',
        body: 'Find recruiter emails from a company domain and check whether an address can receive mail, before you send.',
        where: 'Web app',
      },
    ],
  },
  {
    id: 'track',
    title: 'Keep track',
    intro: 'See where every application stands.',
    items: [
      {
        title: 'Dashboard',
        body: 'Jobs discovered, matched, applied, interviews and offers, with your latest activity.',
        where: 'Web app',
      },
      {
        title: 'Applications',
        body: 'Status, the answers you gave and a timeline for each application, so a follow-up never starts from zero.',
        where: 'Web app',
      },
    ],
  },
];

export const RECRUITER_POINTS: string[] = [
  'Post roles to the ApplyJobs job board',
  'Add your own application questions',
  'Accounts need a company email, not a personal one',
];

/** Sites the autofill extension is set up for (names from the product's adapter list). */
export const SUPPORTED_SITES: string[] = [
  'Greenhouse',
  'Lever',
  'Ashby',
  'Workday',
  'SmartRecruiters',
  'Workable',
  'iCIMS',
  'Taleo',
  'Jobvite',
  'BambooHR',
  'Rippling',
  'Recruitee',
  'LinkedIn',
  'Indeed',
  'Wellfound',
  'Naukri',
  'Internshala',
  'Darwinbox',
  'Zoho Recruit',
  'Keka',
  'Foundit',
  'Unstop',
  'Google Forms',
];

export const STEPS: Array<{ title: string; body: string }> = [
  { title: 'Add your details', body: 'Create a profile and upload your resume. Set your screening answers and writing voice once.' },
  { title: 'Pick jobs', body: 'Discover roles, search startup boards, or paste links. Check the match score and queue the ones you want.' },
  { title: 'Let the extension fill', body: 'ApplyJobs tailors your resume, fills the form and writes the open answers, all in your own Chrome.' },
  { title: 'Review and submit', body: 'Check what was filled, finish any verification check, and press submit yourself.' },
];

export const PRINCIPLES: Array<{ title: string; body: string }> = [
  {
    title: 'It only writes what is true about you.',
    body: 'Every email, letter and answer is checked against your profile and resume. Numbers, tools, employers and claims it cannot find there are removed, or left for you.',
  },
  {
    title: 'You press submit.',
    body: 'Forms are filled for review. When a site asks for a verification check ApplyJobs cannot pass, it stops and tells you.',
  },
  {
    title: 'Your browser, your keys.',
    body: 'It works in your own signed-in Chrome, so it never needs your job-site passwords. Add your own Gemini, Groq, NVIDIA or OpenAI-compatible key if you want; keys are stored encrypted. Startup-board results stay in your browser.',
  },
];

export const FAQ: Array<{ q: string; a: string }> = [
  {
    q: 'Will it submit applications without me?',
    a: 'Not by default. It fills the form and stops for your review. Automatic submit exists only for supported sites, and only when you turn automation on.',
  },
  {
    q: 'Can it make up experience for me?',
    a: 'It is built not to. Drafts are written from your profile and resume, then checked against them. Anything it cannot support, such as a number, a tool or a company, is removed, or the field is left for you.',
  },
  {
    q: 'Which sites does the autofill work on?',
    a: 'Over 1,000 company career pages and job portals across Greenhouse, Lever, Ashby, Workday, SmartRecruiters, Workable, iCIMS, LinkedIn, Wellfound, Naukri and Internshala. On a site that is not on the list, it still tries and tells you which fields it could not fill.',
  },
  {
    q: 'What happens when a site shows a CAPTCHA?',
    a: 'Simple image captchas are read by AI. Checks like reCAPTCHA need a person, so ApplyJobs fills every other field, stops, and marks that application as waiting for you.',
  },
  {
    q: 'Do I need my own AI key?',
    a: 'You can add your own Gemini, Groq, NVIDIA or OpenAI-compatible key in Settings. It is stored encrypted and used for your requests. Writing features such as cover letters and tailored resumes need a working AI key.',
  },
  {
    q: 'Where is my data kept?',
    a: 'Your profile and resumes live in your ApplyJobs account. Results from startup-board searches are saved in your own browser. ApplyJobs does not read or store your job-site passwords.',
  },
  {
    q: 'What does the free plan include?',
    a: 'Free accounts can tailor 5 resumes a day and run 10 email checks a day. Pro and Max remove those limits, and the paid plans add more, such as multi-step apply engines.',
  },
  {
    q: 'Which browser do I need?',
    a: 'The extension is built for Google Chrome. The web app runs in any modern browser.',
  },
];

/** Facts that are true of the product today (counts come from the product's own lists). */
export const FACTS: Array<{ value: string; label: string }> = [
  { value: '1000+', label: 'company career pages & job portals the extension can fill' },
  { value: '12+', label: 'startup and VC job boards you can search in Chrome' },
  { value: '100+', label: 'application fields, dropdowns & screening rules mapped' },
  { value: '100+', label: 'ATS keyword checks, bullet ideas & tailored outputs supported' },
];

/**
 * What the Free plan includes. The product only limits two things on Free (tailored resumes and email checks per
 * day); everything else is open. `limit` items are shown with a different marker.
 */
export const FREE_FEATURES: Array<{ text: string; limit?: boolean }> = [
  { text: 'Discover jobs from any link or company board' },
  { text: 'Search startup and VC boards from your own Chrome' },
  { text: 'Live job board, match scores and the job type and experience filter' },
  { text: 'Resume reader, ATS score and resume suggestions' },
  { text: 'Cover letters in your voice, PDF and DOCX export' },
  { text: 'Chrome extension autofill and the auto-apply queue' },
  { text: 'Smart answers, answer bank and screening answers' },
  { text: 'Recruiter outreach and your own email templates' },
  { text: 'Application tracker and dashboard' },
  { text: 'Bring your own Gemini, Groq, NVIDIA or OpenAI-compatible key' },
];

export const FEATURE_INDEX_LABELS: Record<string, string> = {
  find: 'Find roles',
  prepare: 'Resume and writing',
  apply: 'Fill applications',
  reach: 'Reach recruiters',
  track: 'Track',
};
