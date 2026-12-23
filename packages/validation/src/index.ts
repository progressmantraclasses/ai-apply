import { z } from 'zod';

/** Allows only http:// and https:// URLs (blocks javascript:, data:, vbscript:, file:, etc.). */
export const httpUrlSchema = z
  .string()
  .url('Valid http(s) URL is required')
  .refine(
    (val) => {
      try {
        const p = new URL(val).protocol;
        return p === 'http:' || p === 'https:';
      } catch {
        return false;
      }
    },
    { message: 'Only http:// and https:// URLs are allowed' },
  );

export const jobSearchSchema = z.object({
  q: z.string().max(200).optional(),
  location: z.string().max(150).optional(),
  sourceType: z.string().max(60).optional(),
  atsPlatform: z.string().max(60).optional(),
  workMode: z.string().max(60).optional(),
  employmentType: z.string().max(60).optional(),
  jobTypes: z.string().max(120).optional(),
  experience: z.number().finite().min(0).max(50).optional(),
  closingWindow: z.string().max(40).optional(),
  feed: z.string().max(40).optional(),
  sort: z.string().max(40).optional(),
  page: z.number().int().min(1).max(1000).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

export const registerSchema = z.object({
  email: z.string().email('Valid email is required'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password too long'),
  fullName: z.string().min(2).max(120).optional(),
});

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const refreshSchema = z.object({
  refreshToken: z.string().min(10),
});

export const forgotPasswordSchema = z.object({
  email: z.string().email(),
});

export const resetPasswordSchema = z.object({
  token: z.string().min(16),
  newPassword: z.string().min(8).max(128),
});

export const userAiKeysSchema = z.object({
  geminiApiKey: z.string().max(300).optional().nullable(),
  geminiModel: z.string().max(120).optional().nullable(),
  groqApiKey: z.string().max(300).optional().nullable(),
  groqModel: z.string().max(120).optional().nullable(),
  nvidiaApiKey: z.string().max(300).optional().nullable(),
  nvidiaModel: z.string().max(120).optional().nullable(),
  openaiApiKey: z.string().max(300).optional().nullable(),
  openaiModel: z.string().max(120).optional().nullable(),
  openaiBaseUrl: z.string().max(300).optional().nullable(),
  usePersonalKeysOnly: z.boolean().optional(),
});

export const updateSettingsSchema = z.object({
  automationMode: z.enum(['AUTOFILL', 'APPROVAL', 'RESTRICTED_AUTOMATION']).optional(),
  aiProvider: z.enum(['auto', 'gemini', 'groq', 'nvidia', 'openai', 'mock']).optional(),
  preferences: z.record(z.unknown()).optional(),
  aiKeys: userAiKeysSchema.optional(),
});

export const candidatePreferencesSchema = z.object({
  preferredJobLocations: z.array(z.string()).optional(),
  preferredEmploymentTypes: z.array(z.string()).optional(),
  preferredWorkModes: z.array(z.string()).optional(),
  targetRoles: z.array(z.string()).optional(),
  workAuthorization: z.string().max(200).optional(),
  search: z
    .object({
      minSalary: z.number().nonnegative().optional(),
      minStipend: z.number().nonnegative().optional(),
      excludeKeywords: z.array(z.string().max(60)).max(30).optional(),
      excludeCompanies: z.array(z.string().max(100)).max(50).optional(),
      onlyPreferredLocations: z.boolean().optional(),
      companyTypes: z.array(z.enum(['MNC', 'PRODUCT', 'SERVICE', 'STARTUP', 'GOVT'])).max(5).optional(),
      paidInternshipsOnly: z.boolean().optional(),
    })
    .optional(),
  academics: z
    .object({
      batchYear: z.number().int().min(1990).max(2100).optional(),
      degree: z.string().max(80).optional(),
      branch: z.string().max(80).optional(),
      cgpa: z.number().min(0).max(10).optional(),
      tenthPercent: z.number().min(0).max(100).optional(),
      twelfthPercent: z.number().min(0).max(100).optional(),
      activeBacklogs: z.number().int().min(0).max(50).optional(),
    })
    .optional(),
  screening: z
    .object({
      requiresSponsorship: z.enum(['yes', 'no']).optional(),
      authorizedToWork: z.enum(['yes', 'no']).optional(),
      authorizedToWorkUS: z.enum(['yes', 'no']).optional(),
      authorizedToWorkCanada: z.enum(['yes', 'no']).optional(),
      willingToRelocate: z.enum(['yes', 'no']).optional(),
      remotePreference: z.enum(['remote', 'hybrid', 'onsite', 'flexible']).optional(),
      earliestStartDate: z.string().max(60).optional(),
      salaryCurrency: z.string().max(8).optional(),
      salaryMin: z.number().nonnegative().optional(),
      salaryMax: z.number().nonnegative().optional(),
      eeoDefault: z.enum(['decline', 'answer']).optional(),
    })
    .optional(),
  personal: z
    .object({
      middleName: z.string().max(80).optional(),
      preferredName: z.string().max(80).optional(),
      phoneType: z.enum(['Mobile', 'Home', 'Work', '']).optional(),
      username: z.string().max(100).optional(),
      birthday: z.string().max(20).optional(),
    })
    .optional(),
  address: z
    .object({
      streetAddress: z.string().max(240).optional(),
      city: z.string().max(100).optional(),
      state: z.string().max(100).optional(),
      country: z.string().max(100).optional(),
      postalCode: z.string().max(30).optional(),
    })
    .optional(),
  eeo: z
    .object({
      gender: z.string().max(80).optional(),
      ethnicity: z.string().max(120).optional(),
      hispanic: z.enum(['yes', 'no', 'decline']).optional(),
      veteranStatus: z.string().max(120).optional(),
      armedForces: z.string().max(120).optional(),
      disability: z.string().max(120).optional(),
      lgbt: z.string().max(80).optional(),
    })
    .optional(),
  links: z
    .object({
      twitterUrl: httpUrlSchema.optional().or(z.literal('')),
      behanceUrl: httpUrlSchema.optional().or(z.literal('')),
      dribbbleUrl: httpUrlSchema.optional().or(z.literal('')),
      otherWebsites: z.array(httpUrlSchema).max(10).optional(),
    })
    .optional(),
  other: z
    .object({
      languages: z.array(z.string().max(60)).max(15).optional(),
      defaultSource: z.string().max(120).optional(),
      referredBy: z.string().max(120).optional(),
    })
    .optional(),
  autofillDisabledFields: z.array(z.string().max(60)).max(80).optional(),
  writing: z
    .object({
      voice: z.enum(['professional', 'friendly', 'direct', 'warm-concise']).optional(),
      headline: z.string().max(160).optional(),
      aboutMe: z.string().max(700).optional(),
      careerGoal: z.string().max(500).optional(),
      industriesOfInterest: z.array(z.string().max(60)).max(10).optional(),
      signature: z.string().max(400).optional(),
      sampleWriting: z.array(z.string().max(1500)).max(3).optional(),
      bannedPhrases: z.array(z.string().max(60)).max(30).optional(),
    })
    .optional(),
});

export const educationInputSchema = z.object({
  institution: z.string().min(1),
  degree: z.string().min(1),
  fieldOfStudy: z.string().optional().nullable(),
  startDate: z.string().optional().nullable(),
  endDate: z.string().optional().nullable(),
  grade: z.string().optional().nullable(),
});

export const experienceInputSchema = z.object({
  company: z.string().min(1),
  designation: z.string().min(1),
  employmentType: z.string().optional().nullable(),
  startDate: z.string().optional().nullable(),
  endDate: z.string().optional().nullable(),
  isCurrent: z.boolean().optional(),
  description: z.string().optional().nullable(),
});

export const skillInputSchema = z.object({
  name: z.string().min(1),
  proficiency: z.string().optional().nullable(),
  yearsOfExperience: z.number().min(0).max(60).optional().nullable(),
});

export const projectInputSchema = z.object({
  title: z.string().min(1),
  description: z.string().optional().nullable(),
  technologies: z.array(z.string()).optional(),
  projectUrl: httpUrlSchema.optional().nullable().or(z.literal('')),
});

export const certificationInputSchema = z.object({
  name: z.string().min(1),
  issuer: z.string().optional().nullable(),
  issueDate: z.string().optional().nullable(),
  expiryDate: z.string().optional().nullable(),
  credentialUrl: httpUrlSchema.optional().nullable().or(z.literal('')),
});

export const achievementInputSchema = z.object({
  title: z.string().min(1),
  description: z.string().optional().nullable(),
  date: z.string().optional().nullable(),
});

export const createProfileSchema = z.object({
  fullName: z.string().min(2).max(150),
  email: z.string().email().optional().nullable().or(z.literal('')),
  phone: z.string().max(40).optional().nullable(),
  location: z.string().max(150).optional().nullable(),
  linkedinUrl: httpUrlSchema.optional().nullable().or(z.literal('')),
  githubUrl: httpUrlSchema.optional().nullable().or(z.literal('')),
  portfolioUrl: httpUrlSchema.optional().nullable().or(z.literal('')),
  currentDesignation: z.string().max(150).optional().nullable(),
  experienceYears: z.number().min(0).max(60).optional().nullable(),
  expectedSalary: z.string().max(100).optional().nullable(),
  noticePeriod: z.string().max(100).optional().nullable(),
  preferences: candidatePreferencesSchema.optional().nullable(),
  isDefault: z.boolean().optional(),
  educations: z.array(educationInputSchema).optional(),
  experiences: z.array(experienceInputSchema).optional(),
  skills: z.array(skillInputSchema).optional(),
  projects: z.array(projectInputSchema).optional(),
  certifications: z.array(certificationInputSchema).optional(),
  achievements: z.array(achievementInputSchema).optional(),
});

export const updateProfileSchema = createProfileSchema.partial();

export const createJobSchema = z.object({
  title: z.string().min(1).max(250),
  companyName: z.string().min(1).max(200),
  description: z.string().min(1),
  location: z.string().max(200).optional(),
  employmentType: z.string().max(80).optional(),
  workMode: z.string().max(80).optional(),
  salaryMin: z.number().int().nonnegative().optional(),
  salaryMax: z.number().int().nonnegative().optional(),
  currency: z.string().max(10).optional(),
  applicationUrl: httpUrlSchema,
  sourcePlatform: z
    .enum(['GREENHOUSE', 'LEVER', 'ASHBY', 'WORKDAY', 'LINKEDIN', 'MANUAL'])
    .optional(),
  atsPlatform: z.string().max(60).optional().nullable(),
  syncGroup: z.string().max(120).optional().nullable(),
  postedAt: z.string().optional().nullable(),
  expiresAt: z.string().optional().nullable(),
  capturedViaExtension: z.boolean().optional(),
  externalJobId: z.string().optional(),
  metadata: z.record(z.unknown()).optional(),
});

export const recordExtensionFillSchema = z.object({
  jobId: z.string().uuid().optional(),
  url: httpUrlSchema,
  title: z.string().min(1).max(250).optional(),
  companyName: z.string().min(1).max(200).optional(),
  description: z.string().optional(),
  location: z.string().max(200).optional().nullable(),
  employmentType: z.string().max(80).optional().nullable(),
  workMode: z.string().max(80).optional().nullable(),
  atsPlatform: z.string().max(60).optional().nullable(),
  expiresAt: z.string().optional().nullable(),
  filledCount: z.number().int().nonnegative().optional(),
});

export const importJobUrlSchema = z.object({
  url: httpUrlSchema,
});

export const syncJobsSchema = z.object({
  sourceType: z.enum(['GREENHOUSE', 'LEVER', 'ASHBY']),
  boardToken: z.string().min(1).max(120),
  companyName: z.string().optional(),
});

export const createApplicationSchema = z.object({
  jobId: z.string().uuid(),
  profileId: z.string().uuid(),
  resumeId: z.string().uuid().optional().nullable(),
  status: z
    .enum([
      'SAVED',
      'SHORTLISTED',
      'READY_TO_APPLY',
      'AWAITING_APPROVAL',
      'APPLIED',
      'INTERVIEW',
      'ASSESSMENT',
      'REJECTED',
      'OFFER',
      'WITHDRAWN',
    ])
    .optional(),
  notes: z.string().max(5000).optional(),
  followUpAt: z.string().datetime().optional().nullable(),
});

export const updateApplicationStatusSchema = z.object({
  status: z.enum([
    'SAVED',
    'SHORTLISTED',
    'READY_TO_APPLY',
    'AWAITING_APPROVAL',
    'APPLIED',
    'INTERVIEW',
    'ASSESSMENT',
    'REJECTED',
    'OFFER',
    'WITHDRAWN',
  ]),
  notes: z.string().max(5000).optional(),
  followUpAt: z.string().datetime().optional().nullable(),
  interviewDetails: z.record(z.unknown()).optional().nullable(),
  externalApplicationId: z.string().optional().nullable(),
  explicitUserApproval: z.boolean().optional(),
});

export const saveApplicationAnswersSchema = z.object({
  answers: z.array(
    z.object({
      question: z.string().min(1),
      questionType: z.string().default('text'),
      answer: z.string(),
      generatedByAi: z.boolean().default(false),
      userApproved: z.boolean().default(false),
    }),
  ),
});

export const generateAnswerSchema = z.object({
  profileId: z.string().uuid(),
  jobId: z.string().uuid().optional(),
  question: z.string().min(2).max(2000),
  /** Resume to answer from; default: the one tailored for the job, then the default resume. */
  resumeId: z.string().uuid().optional(),
  questionType: z.string().optional(),
  jobDescription: z.string().optional(),
  applicationId: z.string().uuid().optional(),
  /** Select/radio options and a site length limit let the engine answer in the right shape. */
  options: z.array(z.string().max(300)).max(100).optional(),
  maxLength: z.number().int().positive().max(10000).optional(),
});

export const googleAuthSchema = z.object({
  credential: z.string().min(20).optional(),
  code: z.string().min(5).optional(),
  redirectUri: httpUrlSchema.optional(),
});

export const adminLoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const createCheckoutOrderSchema = z.object({
  planCode: z.enum(['STARTER', 'PRO', 'MAX']),
  billingCycle: z.enum(['MONTHLY', 'YEARLY', 'THREE_MONTH_PASS']),
});

export const verifyPaymentSchema = z.object({
  orderId: z.string().min(3),
  paymentId: z.string().optional(),
  signature: z.string().optional(),
  simulateSuccess: z.boolean().optional(),
});

export const adminUpdateUserSchema = z.object({
  isActive: z.boolean().optional(),
  role: z.enum(['USER', 'RECRUITER', 'ADMIN']).optional(),
  displayName: z.string().max(120).optional().nullable(),
});

export const adminGrantPlanSchema = z.object({
  planCode: z.enum(['FREE', 'STARTER', 'PRO', 'MAX']),
  billingCycle: z.enum(['MONTHLY', 'YEARLY', 'THREE_MONTH_PASS']).default('MONTHLY'),
  durationDays: z.number().int().min(1).max(3650).optional(),
  notes: z.string().max(500).optional(),
});

export const recruiterAuthSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  fullName: z.string().min(2).max(120).optional(),
  companyName: z.string().min(2).max(150).optional(),
});

export const recruiterOtpRequestSchema = z.object({
  email: z.string().email(),
  purpose: z.enum(['login', 'register']).default('login'),
});

export const recruiterOtpVerifySchema = z.object({
  email: z.string().email(),
  otp: z.string().regex(/^\d{6}$/, 'OTP must be a 6-digit code'),
  purpose: z.enum(['login', 'register']).default('login'),
  fullName: z.string().min(2).max(120).optional(),
  companyName: z.string().min(2).max(150).optional(),
});

export const candidateOtpRequestSchema = z.object({
  email: z.string().email('Valid email is required'),
  purpose: z.enum(['login', 'register', 'auto']).default('auto'),
});

export const candidateOtpVerifySchema = z.object({
  email: z.string().email('Valid email is required'),
  otp: z.string().regex(/^\d{6}$/, 'OTP must be a 6-digit code'),
  purpose: z.enum(['login', 'register', 'auto']).default('auto'),
  fullName: z.string().min(2).max(120).optional(),
});

export const customQuestionTypeSchema = z.enum([
  'SHORT_TEXT',
  'PARAGRAPH',
  'MULTIPLE_CHOICE',
  'CHECKBOXES',
  'DROPDOWN',
  'LINEAR_SCALE',
  'YES_NO',
  'DATE',
  'LINK',
  'NUMBER',
]);

export const customQuestionFieldSchema = z.object({
  id: z.string().min(1).max(80),
  label: z.string().min(1).max(400),
  description: z.string().max(800).optional(),
  type: customQuestionTypeSchema,
  required: z.boolean().default(false),
  options: z.array(z.string().min(1).max(200)).max(30).optional(),
  allowOther: z.boolean().optional(),
  scaleMin: z.number().int().min(0).max(1).optional(),
  scaleMax: z.number().int().min(2).max(10).optional(),
  scaleMinLabel: z.string().max(80).optional(),
  scaleMaxLabel: z.string().max(80).optional(),
  placeholder: z.string().max(200).optional(),
});

export const applyOnPlatformSchema = z.object({
  answers: z
    .array(
      z.object({
        questionId: z.string().min(1).max(80),
        question: z.string().min(1).max(400),
        questionType: z.string().min(1).max(60),
        answer: z.string().max(5000),
      }),
    )
    .max(40)
    .optional(),
  /** Which of the user's resumes to attach (e.g. a version tailored for this job). Defaults to the default resume. */
  resumeId: z.string().uuid().optional(),
});

export const recruiterPostJobSchema = z
  .object({
    title: z.string().min(2).max(240),
    companyName: z.string().min(2).max(180).optional(),
    description: z.string().min(10).max(20000),
    location: z.string().max(180).optional().nullable(),
    employmentType: z.string().max(80).optional().nullable(),
    workMode: z.string().max(80).optional().nullable(),
    salaryMin: z.number().int().min(20000, 'Minimum stipend / salary must be at least ₹20,000'),
    salaryMax: z.number().int().min(20000).optional().nullable(),
    currency: z.string().max(10).default('INR'),
    applicationMode: z.enum(['OUR_PLATFORM', 'EXTERNAL_PORTAL']).default('OUR_PLATFORM'),
    applicationUrl: httpUrlSchema.optional().nullable().or(z.literal('')),
    expiresAt: z.string().optional().nullable(),
    customQuestions: z.array(customQuestionFieldSchema).max(30).optional().nullable(),
  })
  .refine(
    (data) => data.applicationMode !== 'EXTERNAL_PORTAL' || Boolean(data.applicationUrl?.trim()),
    { message: 'Company portal URL is required when Application Mode is External Portal', path: ['applicationUrl'] },
  );

export const recruiterUpdateJobSchema = z.object({
  title: z.string().min(2).max(240).optional(),
  companyName: z.string().min(2).max(180).optional(),
  description: z.string().min(10).max(20000).optional(),
  location: z.string().max(180).optional().nullable(),
  employmentType: z.string().max(80).optional().nullable(),
  workMode: z.string().max(80).optional().nullable(),
  salaryMin: z.number().int().min(20000, 'Minimum stipend / salary must be at least ₹20,000').optional(),
  salaryMax: z.number().int().min(20000).optional().nullable(),
  isBoardActive: z.boolean().optional(),
  applicationMode: z.enum(['OUR_PLATFORM', 'EXTERNAL_PORTAL']).optional(),
  applicationUrl: httpUrlSchema.optional().nullable().or(z.literal('')),
  expiresAt: z.string().optional().nullable(),
  customQuestions: z.array(customQuestionFieldSchema).max(30).optional().nullable(),
});

export const adminUpdateJobSchema = z.object({
  title: z.string().min(1).max(250).optional(),
  companyName: z.string().min(1).max(200).optional(),
  description: z.string().min(1).optional(),
  location: z.string().max(200).optional().nullable(),
  employmentType: z.string().max(80).optional().nullable(),
  workMode: z.string().max(80).optional().nullable(),
  salaryMin: z.number().int().nonnegative().optional().nullable(),
  salaryMax: z.number().int().nonnegative().optional().nullable(),
  currency: z.string().max(10).optional().nullable(),
  atsPlatform: z.string().max(60).optional().nullable(),
  syncGroup: z.string().max(120).optional().nullable(),
  isBoardActive: z.boolean().optional(),
  approvalStatus: z.enum(['APPROVED', 'PENDING_APPROVAL', 'REJECTED']).optional(),
  approvalNotes: z.string().max(1000).optional().nullable(),
  applicationMode: z.enum(['OUR_PLATFORM', 'EXTERNAL_PORTAL']).optional(),
  applicationUrl: httpUrlSchema.optional(),
  expiresAt: z.string().optional().nullable(),
  customQuestions: z.array(customQuestionFieldSchema).max(30).optional().nullable(),
});

export const adminJobApprovalSchema = z.object({
  approvalStatus: z.enum(['APPROVED', 'PENDING_APPROVAL', 'REJECTED']),
  approvalNotes: z.string().max(1000).optional().nullable(),
  activateBoard: z.boolean().optional(),
});

export const adminBulkDeleteJobsSchema = z.object({
  syncGroup: z.string().max(120).optional(),
  atsPlatform: z.string().max(60).optional(),
  feed: z.enum(['ALL', 'RECRUITER', 'EXTENSION', 'ATS_SYNC']).optional(),
  status: z.enum(['ALL', 'ACTIVE', 'EXPIRED', 'PAUSED', 'PENDING_APPROVAL', 'REJECTED']).optional(),
  approvalStatus: z.enum(['APPROVED', 'PENDING_APPROVAL', 'REJECTED']).optional(),
  dateField: z.enum(['createdAt', 'postedAt']).default('createdAt'),
  dateFrom: z.string().max(40).optional(),
  dateTo: z.string().max(40).optional(),
  olderThanDays: z.number().int().min(0).max(3650).optional(),
  jobIds: z.array(z.string().uuid()).max(500).optional(),
  dryRun: z.boolean().optional(),
});

export const adminSyncAtsSchema = z.object({
  platform: z.string().min(2).max(60),
  boardToken: z.string().max(150).optional(),
  careerUrl: httpUrlSchema.optional().or(z.literal('')),
  companyName: z.string().max(150).optional(),
  syncGroup: z.string().max(120).optional(),
});

export const adminBulkSyncAtsSchema = z.object({
  platform: z.string().min(2).max(60),
  boardTokens: z.array(z.string().min(1).max(120)).max(50).optional(),
  careerUrl: httpUrlSchema.optional().or(z.literal('')),
  keyword: z.string().max(180).optional(),
  categories: z.array(z.string().min(1).max(60)).max(20).optional(),
  syncGroup: z.string().max(120).optional(),
  location: z.string().max(180).optional(),
  remoteOnly: z.boolean().optional(),
  employmentType: z.enum(['ALL', 'INTERNSHIP', 'FULL_TIME', 'CONTRACT']).default('ALL'),
  minSalary: z.number().int().nonnegative().optional(),
  postedAfter: z.string().max(40).optional(),
  postedBefore: z.string().max(40).optional(),
  postedWithinDays: z.number().int().min(1).max(365).optional(),
  maxJobs: z.number().int().min(1).max(500).default(150),
});

export const adminSyncScrapedJobsSchema = z.object({
  jobs: z.array(createJobSchema).min(1).max(500),
  syncGroup: z.string().max(120).optional(),
});

export const careerPageInputSchema = z.object({
  url: httpUrlSchema,
  companyName: z.string().max(180).optional().nullable(),
  platform: z.string().max(60).optional().nullable(),
  syncGroup: z.string().max(120).optional().nullable(),
  defaultCategories: z.array(z.string().min(1).max(60)).max(20).optional().nullable(),
  defaultKeyword: z.string().max(180).optional().nullable(),
  defaultLocation: z.string().max(180).optional().nullable(),
  defaultEmpType: z.enum(['ALL', 'INTERNSHIP', 'FULL_TIME', 'CONTRACT']).optional().nullable(),
});

export const testCareerPagesSchema = z.object({
  pages: z
    .array(
      z.object({
        url: httpUrlSchema,
        companyName: z.string().max(180).optional().nullable(),
        platform: z.string().max(60).optional().nullable(),
      }),
    )
    .min(1)
    .max(50),
  categories: z.array(z.string().min(1).max(60)).max(20).optional(),
  keyword: z.string().max(180).optional(),
  location: z.string().max(180).optional(),
  remoteOnly: z.boolean().optional(),
  employmentType: z.enum(['ALL', 'INTERNSHIP', 'FULL_TIME', 'CONTRACT']).default('ALL'),
  postedWithinDays: z.number().int().min(1).max(365).optional(),
  postedAfter: z.string().max(40).optional(),
  postedBefore: z.string().max(40).optional(),
});

export const createCareerPagesBulkSchema = z.object({
  pages: z.array(careerPageInputSchema).min(1).max(200),
});

export const updateCareerPageSchema = careerPageInputSchema.partial().extend({
  isActive: z.boolean().optional(),
});

export const syncCareerPagesBatchSchema = z.object({
  ids: z.array(z.string().uuid()).max(100).optional(),
  syncAllActive: z.boolean().optional(),
  categories: z.array(z.string().min(1).max(60)).max(20).optional(),
  keyword: z.string().max(180).optional(),
  syncGroup: z.string().max(120).optional(),
  location: z.string().max(180).optional(),
  remoteOnly: z.boolean().optional(),
  employmentType: z.enum(['ALL', 'INTERNSHIP', 'FULL_TIME', 'CONTRACT']).optional(),
  postedWithinDays: z.number().int().min(1).max(365).optional(),
  postedAfter: z.string().max(40).optional(),
  postedBefore: z.string().max(40).optional(),
  maxJobsPerPage: z.number().int().min(1).max(300).default(150),
});

export const enqueueAutoApplySchema = z.object({
  jobIds: z.array(z.string().uuid()).max(50).optional(),
  urls: z.array(httpUrlSchema.refine((u) => u.length <= 1500, 'URL too long')).max(30).optional(),
  profileId: z.string().uuid().optional().nullable(),
  resumeMode: z.enum(['DEFAULT', 'SELECTED', 'TAILORED']).default('DEFAULT'),
  resumeId: z.string().uuid().optional().nullable(),
});

export const updateAutoApplyItemSchema = z.object({
  profileId: z.string().uuid().optional().nullable(),
  resumeMode: z.enum(['DEFAULT', 'SELECTED', 'TAILORED']).optional(),
  resumeId: z.string().uuid().optional().nullable(),
  status: z.enum(['QUEUED', 'RUNNING', 'FILLED', 'NEEDS_USER', 'APPLIED', 'FAILED', 'SKIPPED']).optional(),
});

export const prepareAutoApplySchema = z.object({
  fallbackToNormal: z.boolean().default(true),
  resumeModeOverride: z.enum(['DEFAULT', 'SELECTED', 'TAILORED']).optional(),
});

export const recordAutoApplyResultSchema = z.object({
  status: z.enum(['FILLED', 'NEEDS_USER', 'APPLIED', 'FAILED', 'SKIPPED']),
  filledCount: z.number().int().min(0).max(500).default(0),
  totalFields: z.number().int().min(0).max(500).default(0),
  missingFields: z.array(z.string().max(300)).max(100).optional(),
  warnings: z.array(z.string().max(500)).max(50).optional(),
  tabUrl: httpUrlSchema.refine((u) => u.length <= 2000, 'URL too long').optional().nullable().or(z.literal('/job-board')),
  errorMessage: z.string().max(1000).optional().nullable(),
  tailoredResumeId: z.string().uuid().optional().nullable(),
  usedNormalFallback: z.boolean().optional(),
  upgradeSuggested: z.boolean().optional(),
});

export const requestAccountDeletionSchema = z.object({
  confirm: z.literal('DELETE', {
    errorMap: () => ({ message: 'Type DELETE to confirm account deletion.' }),
  }),
  reason: z.string().max(400).optional(),
});
