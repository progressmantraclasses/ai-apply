import type { ATSSupportedPlatform, ApplicationStatus, BillingCycle, PlanCode, PricingTierDto } from '@applypilot/shared-types';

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
  skills: 0.35,
  role: 0.2,
  experience: 0.15,
  location: 0.12,
  freshness: 0.08,
  employmentPreference: 0.05,
  salary: 0.05,
} as const;

export const PRICING_CATALOG: PricingTierDto[] = [
  {
    planCode: 'STARTER',
    name: 'Starter',
    tagline: 'For a light job search',
    monthlyInr: 49,
    yearlyInr: 490,
    threeMonthPassInr: 129,
    features: [
      'Every Free feature',
      'Recruiter email checks',
      'New limits every day',
    ],
  },
  {
    planCode: 'PRO',
    name: 'Pro',
    tagline: 'Uses your own AI key',
    popular: true,
    monthlyInr: 199,
    yearlyInr: 1990,
    threeMonthPassInr: 499,
    features: [
      'Add your AI key in Settings',
      'Unlimited rewrites for each job',
      'Starter limits until you add a key',
    ],
  },
  {
    planCode: 'MAX',
    name: 'Max',
    tagline: 'No AI key needed',
    monthlyInr: 299,
    yearlyInr: 2990,
    threeMonthPassInr: 749,
    features: [
      'Our AI is included, with the daily limits above',
      'Add your own key any time in Settings',
    ],
  },
];

export function resolvePlanPricing(
  planCode: PlanCode,
  billingCycle: BillingCycle,
): { amountInr: number; durationDays: number; tier?: PricingTierDto } {
  if (planCode === 'FREE') {
    return { amountInr: 0, durationDays: 30 };
  }
  const tier = PRICING_CATALOG.find((p) => p.planCode === planCode);
  if (!tier) {
    throw new Error(`Unsupported plan: ${planCode}`);
  }
  if (billingCycle === 'YEARLY') {
    return { amountInr: tier.yearlyInr, durationDays: 365, tier };
  }
  if (billingCycle === 'THREE_MONTH_PASS') {
    return { amountInr: tier.threeMonthPassInr, durationDays: 90, tier };
  }
  return { amountInr: tier.monthlyInr, durationDays: 30, tier };
}

export const MIN_RECRUITER_STIPEND_INR = 20_000;

export const FREE_PERSONAL_EMAIL_DOMAINS = new Set<string>([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'yahoo.co.in',
  'yahoo.in',
  'ymail.com',
  'rocketmail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'proton.me',
  'protonmail.com',
  'pm.me',
  'aol.com',
  'rediffmail.com',
  'rediff.com',
  'sify.com',
  'yandex.com',
  'yandex.ru',
  'yandex.in',
  'gmx.com',
  'gmx.net',
  'gmx.de',
  'mail.com',
  'mail.ru',
  'tutanota.com',
  'tuta.io',
  'tuta.com',
  'zoho.com',
  'zoho.in',
  'zohomail.com',
  'zohomail.in',
  'fastmail.com',
  'hey.com',
  'duck.com',
  'inbox.com',
  'lycos.com',
  'qq.com',
  '163.com',
  '126.com',
  'naver.com',
  'daum.net',
  'web.de',
  'freenet.de',
  'btinternet.com',
  'comcast.net',
  'verizon.net',
  'att.net',
  'bellsouth.net',
  'sbcglobal.net',
  'earthlink.net',
  'cox.net',
  'optonline.net',
  'sky.com',
  'virginmedia.com',
  'talktalk.net',
  'orange.fr',
  'wanadoo.fr',
  'free.fr',
  'laposte.net',
  'libero.it',
  'virgilio.it',
  'tiscali.it',
  'terra.com.br',
  'uol.com.br',
  'bol.com.br',
  'mailinator.com',
  'yopmail.com',
  'guerrillamail.com',
  '10minutemail.com',
  'tempmail.com',
  'temp-mail.org',
  'trashmail.com',
  'sharklasers.com',
  'dispostable.com',
  'fakeinbox.com',
  'maildrop.cc',
  'getnada.com',
  'mohmal.com',
]);

export function extractEmailDomain(email: string): string {
  const parts = String(email || '').trim().toLowerCase().split('@');
  return parts.length === 2 ? parts[1].trim() : '';
}

export function isCompanyWorkEmail(email: string): boolean {
  const clean = String(email || '').trim().toLowerCase();
  const domain = extractEmailDomain(clean);
  if (!domain || !domain.includes('.') || domain.length < 4) return false;
  if (FREE_PERSONAL_EMAIL_DOMAINS.has(domain)) return false;
  return true;
}

export const ADMIN_SYNC_ATS_PLATFORMS: Array<{
  platform: string;
  name: string;
  syncMode: 'BOARD_TOKEN' | 'CAREER_URL';
  placeholder: string;
}> = [
  { platform: 'GREENHOUSE', name: 'Greenhouse', syncMode: 'BOARD_TOKEN', placeholder: 'e.g. stripe, razorpay, airbnb' },
  { platform: 'LEVER', name: 'Lever', syncMode: 'BOARD_TOKEN', placeholder: 'e.g. netflix, vercel, meesho' },
  { platform: 'ASHBY', name: 'Ashby', syncMode: 'BOARD_TOKEN', placeholder: 'e.g. linear, ramp, openai' },
  { platform: 'WORKABLE', name: 'Workable', syncMode: 'BOARD_TOKEN', placeholder: 'e.g. company-slug' },
  { platform: 'SMARTRECRUITERS', name: 'SmartRecruiters', syncMode: 'BOARD_TOKEN', placeholder: 'e.g. Visa, Bosch' },
  { platform: 'PINPOINT', name: 'Pinpoint', syncMode: 'BOARD_TOKEN', placeholder: 'e.g. subdomain' },
  { platform: 'BREEZY', name: 'Breezy HR', syncMode: 'BOARD_TOKEN', placeholder: 'e.g. company-subdomain' },
  { platform: 'RECRUITEE', name: 'Recruitee', syncMode: 'BOARD_TOKEN', placeholder: 'e.g. company-subdomain' },
  { platform: 'WORKDAY', name: 'Workday', syncMode: 'CAREER_URL', placeholder: 'https://company.wd5.myworkdayjobs.com/...' },
  { platform: 'LINKEDIN', name: 'LinkedIn Jobs', syncMode: 'CAREER_URL', placeholder: 'https://www.linkedin.com/jobs/view/...' },
  { platform: 'NAUKRI', name: 'Naukri', syncMode: 'CAREER_URL', placeholder: 'https://www.naukri.com/job-listings-...' },
  { platform: 'UNSTOP', name: 'Unstop', syncMode: 'CAREER_URL', placeholder: 'https://unstop.com/jobs/...' },
  { platform: 'SUPERSET', name: 'Superset', syncMode: 'CAREER_URL', placeholder: 'https://app.joinsuperset.com/...' },
  { platform: 'INSTAHYRE', name: 'Instahyre', syncMode: 'CAREER_URL', placeholder: 'https://www.instahyre.com/...' },
  { platform: 'WELLFOUND', name: 'Wellfound', syncMode: 'CAREER_URL', placeholder: 'https://wellfound.com/company/.../jobs' },
  { platform: 'ICIMS', name: 'iCIMS', syncMode: 'CAREER_URL', placeholder: 'https://careers-company.icims.com/...' },
  { platform: 'ZOHO_RECRUIT', name: 'Zoho Recruit', syncMode: 'CAREER_URL', placeholder: 'https://company.zohorecruit.in/jobs' },
  { platform: 'KEKA', name: 'Keka Hire', syncMode: 'CAREER_URL', placeholder: 'https://company.keka.com/careers' },
  { platform: 'DARWINBOX', name: 'Darwinbox', syncMode: 'CAREER_URL', placeholder: 'https://company.darwinbox.in/ms/candidate/careers' },
  { platform: 'BAMBOOHR', name: 'BambooHR', syncMode: 'CAREER_URL', placeholder: 'https://company.bamboohr.com/careers' },
  { platform: 'RIPPLING', name: 'Rippling', syncMode: 'CAREER_URL', placeholder: 'https://ats.rippling.com/...' },
  { platform: 'JAZZHR', name: 'JazzHR', syncMode: 'CAREER_URL', placeholder: 'https://company.applytojob.com/apply' },
  { platform: 'TEAMTAILOR', name: 'Teamtailor', syncMode: 'CAREER_URL', placeholder: 'https://careers.company.com/jobs' },
  { platform: 'CUSTOM_CAREER_URL', name: 'Custom Company Career Page', syncMode: 'CAREER_URL', placeholder: 'https://careers.startup.com/jobs' },
];

export const CURATED_ATS_BOARD_TOKENS: Record<string, Array<{ token: string; company: string }>> = {
  GREENHOUSE: [
    { token: 'stripe', company: 'Stripe' },
    { token: 'airbnb', company: 'Airbnb' },
    { token: 'databricks', company: 'Databricks' },
    { token: 'anthropic', company: 'Anthropic' },
    { token: 'coinbase', company: 'Coinbase' },
    { token: 'figma', company: 'Figma' },
    { token: 'gitlab', company: 'GitLab' },
    { token: 'discord', company: 'Discord' },
    { token: 'dropbox', company: 'Dropbox' },
    { token: 'cloudflare', company: 'Cloudflare' },
    { token: 'pinterest', company: 'Pinterest' },
    { token: 'scaleai', company: 'Scale AI' },
    { token: 'duolingo', company: 'Duolingo' },
    { token: 'mongodb', company: 'MongoDB' },
    { token: 'elastic', company: 'Elastic' },
    { token: 'postman', company: 'Postman' },
    { token: 'browserstack', company: 'BrowserStack' },
  ],
  LEVER: [
    { token: 'atlassian', company: 'Atlassian' },
    { token: 'palantir', company: 'Palantir' },
    { token: 'spotify', company: 'Spotify' },
    { token: 'plaid', company: 'Plaid' },
    { token: 'zoox', company: 'Zoox' },
    { token: 'meesho', company: 'Meesho' },
  ],
  ASHBY: [
    { token: 'linear', company: 'Linear' },
    { token: 'ramp', company: 'Ramp' },
    { token: 'openai', company: 'OpenAI' },
    { token: 'perplexity', company: 'Perplexity' },
    { token: 'replit', company: 'Replit' },
    { token: 'vanta', company: 'Vanta' },
    { token: 'cohere', company: 'Cohere' },
    { token: 'supabase', company: 'Supabase' },
    { token: 'vercel', company: 'Vercel' },
    { token: 'posthog', company: 'PostHog' },
  ],
  SMARTRECRUITERS: [
    { token: 'Visa', company: 'Visa' },
    { token: 'BoschGroup', company: 'Bosch' },
    { token: 'PublicisGroupe', company: 'Publicis Groupe' },
  ],
  WORKABLE: [
    { token: 'workable', company: 'Workable' },
  ],
};

export interface SyncRolePreset {
  id: string;
  label: string;
  defaultIntern: boolean;
  keywords: string[];
}

export const ADMIN_SYNC_ROLE_PRESETS: SyncRolePreset[] = [
  {
    id: 'SWE_INTERN',
    label: 'Software Engineering Intern',
    defaultIntern: true,
    keywords: [
      'software engineer',
      'software engineering',
      'software developer',
      'sde',
      'swe',
      'backend',
      'frontend',
      'full stack',
      'fullstack',
      'web developer',
      'platform engineer',
    ],
  },
  {
    id: 'AIML_INTERN',
    label: 'AI / ML Intern',
    defaultIntern: true,
    keywords: [
      'ai/ml',
      'ai ml',
      'artificial intelligence',
      'machine learning',
      'deep learning',
      'llm',
      'genai',
      'generative ai',
      'nlp',
      'computer vision',
      'ml engineer',
      'ai engineer',
      'data scientist',
    ],
  },
  {
    id: 'MOBILE_APP_INTERN',
    label: 'Mobile App Intern',
    defaultIntern: true,
    keywords: [
      'mobile app',
      'mobile engineer',
      'mobile developer',
      'android',
      'ios',
      'react native',
      'flutter',
      'swift',
      'kotlin',
    ],
  },
  {
    id: 'DATA_ANALYST_INTERN',
    label: 'Data Analyst Intern',
    defaultIntern: true,
    keywords: [
      'data analyst',
      'data analytics',
      'business intelligence',
      'bi analyst',
      'sql analyst',
      'analytics intern',
      'data science',
    ],
  },
  {
    id: 'PRODUCT_ANALYST_INTERN',
    label: 'Product Analyst Intern',
    defaultIntern: true,
    keywords: [
      'product analyst',
      'product analytics',
      'growth analyst',
      'decision scientist',
    ],
  },
  {
    id: 'PRODUCT_INTERN',
    label: 'Product Intern',
    defaultIntern: true,
    keywords: [
      'product intern',
      'product management',
      'associate product',
      'apm',
      'product manager',
    ],
  },
];

export function inferSyncGroup(
  title: string,
  description?: string | null,
  explicitGroup?: string | null,
  selectedCategoryIds?: string[],
): string {
  const explicit = explicitGroup?.trim();
  if (explicit) return explicit;

  const titleLower = (title || '').toLowerCase();
  const hay = `${titleLower} ${(description || '').slice(0, 800).toLowerCase()}`;

  const pool =
    selectedCategoryIds && selectedCategoryIds.length > 0
      ? ADMIN_SYNC_ROLE_PRESETS.filter((p) => selectedCategoryIds.includes(p.id))
      : ADMIN_SYNC_ROLE_PRESETS;

  // Check title first so e.g. "Product Analyst" matches before generic "Product Intern"
  for (const preset of pool) {
    if (preset.keywords.some((kw) => titleLower.includes(kw))) {
      return preset.label;
    }
  }
  for (const preset of pool) {
    if (preset.keywords.some((kw) => hay.includes(kw))) {
      return preset.label;
    }
  }
  return 'General';
}

export interface PlanLimits {
  /** Applications filled, counted per job. `null` means unlimited, here and below. */
  autofills: number | null;
  /** The free plan's autofills are a one-time allowance; paid plans get theirs every day. */
  autofillPeriod: 'total' | 'day';
  tailoredResumesPerDay: number | null;
  /** Rewrites of the same job's resume after the first one. */
  regenerationsPerJob: number | null;
  aiEmailsPerDay: number | null;
  linkedinMessagesPerDay: number | null;
  /** Email validator / domain finder units per UTC day (a domain search costs EMAIL_DOMAIN_SEARCH_UNITS). */
  emailChecksPerDay: number | null;
}

/** What each plan allows. Pro runs on the user's own AI key; the others run on JobSpirit' AI. Days are UTC days. */
export const PLAN_LIMITS: Record<PlanCode, PlanLimits> = {
  FREE: {
    autofills: 5,
    autofillPeriod: 'total',
    tailoredResumesPerDay: 1,
    regenerationsPerJob: 3,
    aiEmailsPerDay: 2,
    linkedinMessagesPerDay: 2,
    emailChecksPerDay: 0,
  },
  STARTER: {
    autofills: 49,
    autofillPeriod: 'day',
    tailoredResumesPerDay: 5,
    regenerationsPerJob: 3,
    aiEmailsPerDay: 29,
    linkedinMessagesPerDay: 29,
    emailChecksPerDay: 29,
  },
  PRO: {
    autofills: null,
    autofillPeriod: 'day',
    tailoredResumesPerDay: 30,
    regenerationsPerJob: null,
    aiEmailsPerDay: null,
    linkedinMessagesPerDay: null,
    emailChecksPerDay: null,
  },
  MAX: {
    autofills: 29,
    autofillPeriod: 'day',
    tailoredResumesPerDay: 10,
    regenerationsPerJob: 3,
    aiEmailsPerDay: 10,
    linkedinMessagesPerDay: 10,
    emailChecksPerDay: 10,
  },
};

/**
 * The limits in force for one user. Pro needs the user's own AI key and works like Starter until one is added.
 * An own key also removes every limit on Max, and the autofill limit on Free and Starter.
 */
export function planLimits(planCode?: string | null, hasOwnKey = false): PlanLimits {
  if (planCode === 'PRO') return hasOwnKey ? PLAN_LIMITS.PRO : PLAN_LIMITS.STARTER;
  const base = PLAN_LIMITS[(planCode ?? 'FREE') as PlanCode] ?? PLAN_LIMITS.FREE;
  if (!hasOwnKey) return base;
  if (planCode !== 'MAX') return { ...base, autofills: null };
  return {
    autofills: null,
    autofillPeriod: 'day',
    tailoredResumesPerDay: null,
    regenerationsPerJob: null,
    aiEmailsPerDay: null,
    linkedinMessagesPerDay: null,
    emailChecksPerDay: null,
  };
}

/** What someone who has hit a limit can do about it. */
export function limitAdvice(planCode?: string | null, hasOwnKey = false): string {
  if (planCode === 'MAX') return 'Add your own AI key in Settings to remove every limit.';
  if (planCode === 'PRO') return hasOwnKey ? 'It resets tomorrow.' : 'Add your own AI key in Settings to turn on your Pro limits.';
  if (planCode === 'STARTER') return 'It resets tomorrow, or see the plans for more.';
  return 'See the plans for more.';
}

export const EMAIL_DOMAIN_SEARCH_UNITS = 3;

export const ACCOUNT_DELETION_GRACE_DAYS = 30;

export interface AutofillFieldGroup {
  id: string;
  label: string;
  fields: Array<{ key: string; label: string }>;
}

/**
 * Canonical field groups shown in "Fields to autofill" settings.
 * Similar existing fields are intentionally unified (Full Name = Legal Name, Portfolio = Website).
 */
export const AUTOFILL_FIELD_GROUPS: AutofillFieldGroup[] = [
  {
    id: 'personal',
    label: 'Personal Information',
    fields: [
      { key: 'firstName', label: 'First Name' },
      { key: 'lastName', label: 'Last Name' },
      { key: 'fullName', label: 'Full / Legal Name' },
      { key: 'middleName', label: 'Middle Name' },
      { key: 'preferredName', label: 'Preferred Name' },
      { key: 'email', label: 'Email' },
      { key: 'phone', label: 'Phone' },
      { key: 'phoneType', label: 'Phone Type' },
      { key: 'phoneCountryCode', label: 'Phone Country' },
      { key: 'username', label: 'Username' },
      { key: 'birthday', label: 'Birthday' },
    ],
  },
  {
    id: 'location',
    label: 'Location',
    fields: [
      { key: 'location', label: 'Location' },
      { key: 'streetAddress', label: 'Address' },
      { key: 'city', label: 'City' },
      { key: 'state', label: 'State' },
      { key: 'country', label: 'Country' },
      { key: 'postalCode', label: 'Postal Code' },
    ],
  },
  {
    id: 'documents',
    label: 'Documents',
    fields: [
      { key: 'resume', label: 'Resume' },
      { key: 'coverLetter', label: 'Cover Letter' },
    ],
  },
  {
    id: 'education',
    label: 'Education',
    fields: [
      { key: 'education', label: 'Education Details' },
      { key: 'highestDegree', label: 'Highest Degree' },
      { key: 'graduationDate', label: 'Graduation Date' },
    ],
  },
  {
    id: 'experience',
    label: 'Experience',
    fields: [
      { key: 'experience', label: 'Experience History' },
      { key: 'currentCompany', label: 'Current Company' },
      { key: 'experienceCurrent', label: 'Currently Working' },
    ],
  },
  {
    id: 'eeo',
    label: 'EEO (Self-Identification)',
    fields: [
      { key: 'eeoGender', label: 'Gender' },
      { key: 'eeoEthnicity', label: 'Ethnicity' },
      { key: 'eeoHispanic', label: 'Hispanic' },
      { key: 'eeoVeteran', label: 'Veteran Status' },
      { key: 'eeoArmedForces', label: 'Armed Forces' },
      { key: 'eeoDisability', label: 'Disability' },
      { key: 'eeoLgbt', label: 'LGBT' },
    ],
  },
  {
    id: 'workAuth',
    label: 'Work Authorization',
    fields: [
      { key: 'workAuth', label: 'Work Authorization' },
      { key: 'workAuthUS', label: 'Work Authorization (US)' },
      { key: 'workAuthCanada', label: 'Work Authorization (Canada)' },
      { key: 'sponsorship', label: 'Sponsorship' },
    ],
  },
  {
    id: 'links',
    label: 'Social & Links',
    fields: [
      { key: 'linkedinUrl', label: 'LinkedIn' },
      { key: 'githubUrl', label: 'GitHub' },
      { key: 'portfolioUrl', label: 'Portfolio / Website' },
      { key: 'twitterUrl', label: 'Twitter / X' },
      { key: 'behanceUrl', label: 'Behance' },
      { key: 'dribbbleUrl', label: 'Dribbble' },
      { key: 'otherWebsites', label: 'Additional Websites' },
    ],
  },
  {
    id: 'other',
    label: 'Other',
    fields: [
      { key: 'skills', label: 'Skills' },
      { key: 'languages', label: 'Language' },
      { key: 'defaultSource', label: 'Source' },
      { key: 'referredBy', label: 'Referred By' },
      { key: 'currentDate', label: 'Current Date' },
    ],
  },
];

export * from './job-level';
export * from './india-mnc-careers';
