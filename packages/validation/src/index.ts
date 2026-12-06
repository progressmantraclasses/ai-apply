import { z } from 'zod';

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
  workAuthorization: z.string().optional(),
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
  projectUrl: z.string().url().optional().nullable().or(z.literal('')),
});

export const certificationInputSchema = z.object({
  name: z.string().min(1),
  issuer: z.string().optional().nullable(),
  issueDate: z.string().optional().nullable(),
  expiryDate: z.string().optional().nullable(),
  credentialUrl: z.string().url().optional().nullable().or(z.literal('')),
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
  linkedinUrl: z.string().url().optional().nullable().or(z.literal('')),
  githubUrl: z.string().url().optional().nullable().or(z.literal('')),
  portfolioUrl: z.string().url().optional().nullable().or(z.literal('')),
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
  applicationUrl: z.string().url(),
  sourcePlatform: z
    .enum(['GREENHOUSE', 'LEVER', 'ASHBY', 'WORKDAY', 'LINKEDIN', 'MANUAL'])
    .optional(),
  externalJobId: z.string().optional(),
  metadata: z.record(z.unknown()).optional(),
});

export const importJobUrlSchema = z.object({
  url: z.string().url(),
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
  questionType: z.string().optional(),
  jobDescription: z.string().optional(),
  applicationId: z.string().uuid().optional(),
});
