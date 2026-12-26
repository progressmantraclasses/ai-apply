/**
 * Landing page content. Everything here describes something the product actually does today.
 * No customer counts, testimonials or invented performance numbers.
 */

import { PLAN_LIMITS } from '@applypilot/config';

const FREE = PLAN_LIMITS.FREE;

export interface Feature {
  /** Key of the drawing in feature-art.tsx. */
  id: string;
  title: string;
  body: string;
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
    title: 'Find',
    intro: 'Every opening in one list.',
    items: [
      { id: 'discover', title: 'Discover jobs', body: 'Paste a job link or a company board. The role is saved to your list.' },
      { id: 'boards', title: 'Startup and VC boards', body: 'Search YC, Wellfound, a16z, Sequoia, Peak XV and more from your own Chrome.' },
      { id: 'board', title: 'Job board', body: 'Roles that recruiters post directly on JobSpirit.' },
      { id: 'match', title: 'Match score', body: 'See which skills fit and which are missing, before you apply.' },
    ],
  },
  {
    id: 'prepare',
    title: 'Prepare',
    intro: 'One resume, reshaped for each job.',
    items: [
      { id: 'reader', title: 'Resume reader', body: 'Upload a PDF or DOCX. Roles, skills and projects are picked out for you.' },
      { id: 'tailor', title: 'Tailor for each job', body: 'Rewrites your bullets with the job’s keywords and gives a reason for each change.' },
      { id: 'ats', title: 'ATS score', body: 'An estimate with the working shown: keywords, title, sections, format.' },
      { id: 'export', title: 'PDF and DOCX export', body: 'Three ATS-safe templates, fitted to one or two pages.' },
      { id: 'letter', title: 'Cover letters', body: 'Written for one job at one company, in your voice.' },
      { id: 'suggest', title: 'Resume suggestions', body: 'Bullet and project ideas, with blanks for your real numbers.' },
      { id: 'voice', title: 'Your writing voice', body: 'Set a tone, samples and words you never use. Drafts follow it.' },
    ],
  },
  {
    id: 'apply',
    title: 'Apply',
    intro: 'Forms filled, last click yours.',
    items: [
      { id: 'autofill', title: 'Autofill in Chrome', body: 'Fills long, multi-step forms and attaches your resume.' },
      { id: 'queue', title: 'Auto-apply queue', body: 'Line up many jobs and let the extension work through them.' },
      { id: 'answers', title: 'Screening answers', body: 'Visa, salary and notice period come from you, never from a guess.' },
      { id: 'bank', title: 'Answer bank', body: 'Approve an answer once and reuse it next time.' },
      { id: 'captcha', title: 'Verification checks', body: 'Reads simple image captchas. For the rest, it waits for you.' },
      { id: 'submit', title: 'You press submit', body: 'Auto-submit works only on supported sites, and only if you turn it on.' },
    ],
  },
  {
    id: 'reach',
    title: 'Reach',
    intro: 'Talk to the people hiring.',
    items: [
      { id: 'outreach', title: 'Recruiter outreach', body: 'LinkedIn notes, or emails from your own Gmail: first message, referral, follow-up.' },
      { id: 'template', title: 'Email templates', body: 'Your wording. Names and roles are filled in, and edits are shown.' },
      { id: 'email', title: 'Email finder and checker', body: 'Find recruiter emails and check that they can receive mail.' },
    ],
  },
  {
    id: 'track',
    title: 'Track',
    intro: 'Know where everything stands.',
    items: [
      { id: 'dashboard', title: 'Dashboard', body: 'Discovered, matched, applied, interviews and offers at a glance.' },
      { id: 'applications', title: 'Applications', body: 'Status, answers and a timeline for every application.' },
    ],
  },
];

export const CHROME_WEB_STORE_URL =
  'https://chromewebstore.google.com/detail/jobspirit-%E2%80%94-ai-job-applic/npimoncppkcjgjkdbbjcffbmhoaldjog';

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
  { title: 'Let the extension fill', body: 'JobSpirit tailors your resume, fills the form and writes the open answers, all in your own Chrome.' },
  { title: 'Review and submit', body: 'Check what was filled, finish any verification check, and press submit yourself.' },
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
    a: 'Simple image captchas are read by AI. Checks like reCAPTCHA need a person, so JobSpirit fills every other field, stops, and marks that application as waiting for you.',
  },
  {
    q: 'Do I need my own AI key?',
    a: 'You can add your own Gemini, Groq, NVIDIA or OpenAI-compatible key in Settings. It is stored encrypted and used for your requests. Writing features such as cover letters and tailored resumes need a working AI key.',
  },
  {
    q: 'Where is my data kept?',
    a: 'Your profile and resumes live in your JobSpirit account. Results from startup-board searches are saved in your own browser. JobSpirit does not read or store your job-site passwords.',
  },
  {
    q: 'What does the free plan include?',
    a: `${FREE.autofills} autofills in total (unlimited with your own AI key). Every day: ${FREE.tailoredResumesPerDay} tailored resume, ${FREE.aiEmailsPerDay} AI emails and ${FREE.linkedinMessagesPerDay} LinkedIn messages. Paid plans raise these limits and add recruiter email checks.`,
  },
  {
    q: 'Which browser do I need?',
    a: 'The extension is built for Google Chrome. The web app runs in any modern browser.',
  },
];

/** What the Free plan includes. Its limits live in PLAN_LIMITS. */
export const FREE_FEATURES: string[] = [
  'Autofill and auto-apply queue in Chrome',
  'Match score, ATS score and cover letters',
  'Recruiter emails and LinkedIn notes',
  'Job boards and application tracker',
];
