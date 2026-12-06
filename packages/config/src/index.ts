import type { ATSSupportedPlatform, ApplicationStatus } from '@applypilot/shared-types';

export const API_PREFIX = '/api/v1';

export const QUEUE_NAMES = {
  RESUME_PARSE: 'resume-parse',
  JOB_INGESTION: 'job-ingestion',
  AI_MATCHING: 'ai-matching',
  AI_ANSWERS: 'ai-answers',
  APPLICATION_PROCESSING: 'application-processing',
  NOTIFICATIONS: 'notifications',
} as const;

export const ALLOWED_RESUME_MIME_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
] as const;

export const ALLOWED_RESUME_EXTENSIONS = ['.pdf', '.docx'] as const;

export const APPLICATION_STATUS_ORDER: ApplicationStatus[] = [
  'SAVED',
  'SHORTLISTED',
  'READY_TO_APPLY',
  'AWAITING_APPROVAL',
  'APPLIED',
  'INTERVIEW',
  'ASSESSMENT',
  'OFFER',
  'REJECTED',
  'WITHDRAWN',
];

export const SUPPORTED_ATS_PLATFORMS: ATSSupportedPlatform[] = [
  {
    platform: 'GREENHOUSE',
    name: 'Greenhouse',
    supportsPublicJobSync: true,
    supportsAutofill: true,
    supportsRestrictedAutoSubmit: true,
    notes: 'Public Job Board API supported; semantic label-based autofill and guarded submission.',
  },
  {
    platform: 'LEVER',
    name: 'Lever',
    supportsPublicJobSync: true,
    supportsAutofill: true,
    supportsRestrictedAutoSubmit: true,
    notes: 'Public Postings API supported; semantic autofill and explicit approval workflow.',
  },
  {
    platform: 'ASHBY',
    name: 'Ashby',
    supportsPublicJobSync: true,
    supportsAutofill: true,
    supportsRestrictedAutoSubmit: false,
    notes: 'Public Job Posting API supported; autofill + user review before submission.',
  },
  {
    platform: 'WORKDAY',
    name: 'Workday',
    supportsPublicJobSync: false,
    supportsAutofill: true,
    supportsRestrictedAutoSubmit: false,
    notes: 'Multi-step assisted autofill in user-authenticated browser session; manual submit.',
  },
  {
    platform: 'LINKEDIN',
    name: 'LinkedIn',
    supportsPublicJobSync: false,
    supportsAutofill: true,
    supportsRestrictedAutoSubmit: false,
    notes: 'User-directed Easy Apply & job detail assistance inside user browser session; never bypasses auth or anti-bot protections.',
  },
  {
    platform: 'SMARTRECRUITERS',
    name: 'SmartRecruiters',
    supportsPublicJobSync: false,
    supportsAutofill: true,
    supportsRestrictedAutoSubmit: false,
    notes: 'Extension page detection, semantic autofill, and user-controlled submission.',
  },
  {
    platform: 'WORKABLE',
    name: 'Workable',
    supportsPublicJobSync: false,
    supportsAutofill: true,
    supportsRestrictedAutoSubmit: false,
    notes: 'Extension page detection, semantic autofill, and user-controlled submission.',
  },
  {
    platform: 'BAMBOOHR',
    name: 'BambooHR',
    supportsPublicJobSync: false,
    supportsAutofill: true,
    supportsRestrictedAutoSubmit: false,
    notes: 'Extension page detection, semantic autofill, and user-controlled submission.',
  },
  {
    platform: 'ICIMS',
    name: 'iCIMS',
    supportsPublicJobSync: false,
    supportsAutofill: true,
    supportsRestrictedAutoSubmit: false,
    notes: 'Extension page detection, semantic autofill, and user-controlled submission.',
  },
  {
    platform: 'RIPPLING',
    name: 'Rippling ATS',
    supportsPublicJobSync: false,
    supportsAutofill: true,
    supportsRestrictedAutoSubmit: false,
    notes: 'Extension page detection, semantic autofill, and user-controlled submission.',
  },
  {
    platform: 'TALEO',
    name: 'Oracle Taleo',
    supportsPublicJobSync: false,
    supportsAutofill: true,
    supportsRestrictedAutoSubmit: false,
    notes: 'Extension page detection and assisted autofill.',
  },
  {
    platform: 'JOBVITE',
    name: 'Jobvite',
    supportsPublicJobSync: false,
    supportsAutofill: true,
    supportsRestrictedAutoSubmit: false,
    notes: 'Extension page detection and assisted autofill.',
  },
  {
    platform: 'RECRUITEE',
    name: 'Recruitee',
    supportsPublicJobSync: false,
    supportsAutofill: true,
    supportsRestrictedAutoSubmit: false,
    notes: 'Extension page detection and assisted autofill.',
  },
  {
    platform: 'INDEED',
    name: 'Indeed',
    supportsPublicJobSync: false,
    supportsAutofill: true,
    supportsRestrictedAutoSubmit: false,
    notes: 'User-directed job detail extraction and assisted form fill.',
  },
  {
    platform: 'WELLFOUND',
    name: 'Wellfound (AngelList)',
    supportsPublicJobSync: false,
    supportsAutofill: true,
    supportsRestrictedAutoSubmit: false,
    notes: 'User-directed job detail extraction and assisted form fill.',
  },
  {
    platform: 'NAUKRI',
    name: 'Naukri',
    supportsPublicJobSync: false,
    supportsAutofill: true,
    supportsRestrictedAutoSubmit: false,
    notes: 'User-directed job detail extraction and assisted form fill.',
  },
  {
    platform: 'INTERNSHALA',
    name: 'Internshala',
    supportsPublicJobSync: false,
    supportsAutofill: true,
    supportsRestrictedAutoSubmit: false,
    notes: 'User-directed job detail extraction and assisted form fill.',
  },
  {
    platform: 'GOOGLE_FORMS',
    name: 'Google Forms',
    supportsPublicJobSync: false,
    supportsAutofill: true,
    supportsRestrictedAutoSubmit: false,
    notes: 'Extracts Google Forms questions, radios, checkboxes, and fills verified profile/AI answers.',
  },
  {
    platform: 'GENERIC',
    name: 'Generic Career Page / Form',
    supportsPublicJobSync: false,
    supportsAutofill: true,
    supportsRestrictedAutoSubmit: false,
    notes: 'Universal fallback using JSON-LD JobPosting schema and semantic form labels on custom company career sites.',
  },
];

export const MATCH_WEIGHTS = {
  skills: 0.55,
  experience: 0.2,
  location: 0.15,
  employmentPreference: 0.1,
} as const;
