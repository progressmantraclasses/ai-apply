/** Public feature pages. Kept apart from their content so menus and the footer do not ship the full copy to the browser. */
export const FEATURE_LINKS = [
  { slug: 'free-auto-apply-jobs', label: 'Free auto apply' },
  { slug: 'linkedin-auto-apply', label: 'LinkedIn auto apply' },
  { slug: 'naukri-internshala-autofill', label: 'Naukri and Internshala' },
  { slug: 'job-application-autofill', label: 'Application autofill' },
  { slug: 'startup-job-boards', label: 'Startup job boards' },
  { slug: 'ai-resume-tailor', label: 'AI resume tailor' },
  { slug: 'ats-score-checker', label: 'ATS score checker' },
  { slug: 'cover-letter-generator', label: 'Cover letter generator' },
  { slug: 'linkedin-message-to-recruiter', label: 'LinkedIn recruiter messages' },
  { slug: 'cold-email-for-jobs', label: 'Cold email for jobs' },
  { slug: 'recruiter-email-finder', label: 'Recruiter email finder' },
] as const;

export type FeatureSlug = (typeof FEATURE_LINKS)[number]['slug'];

export const featurePath = (slug: FeatureSlug) => `/features/${slug}`;
