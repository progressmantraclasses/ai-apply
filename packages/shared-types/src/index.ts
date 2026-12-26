export type AutomationMode = 'AUTOFILL' | 'APPROVAL' | 'RESTRICTED_AUTOMATION';

export type ResumeParseStatus = 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED';

export type JobSourceType =
  | 'GREENHOUSE'
  | 'LEVER'
  | 'ASHBY'
  | 'WORKDAY'
  | 'LINKEDIN'
  | 'MANUAL';

export type ATSPlatform =
  | 'GREENHOUSE'
  | 'LEVER'
  | 'ASHBY'
  | 'WORKDAY'
  | 'LINKEDIN'
  | 'SMARTRECRUITERS'
  | 'WORKABLE'
  | 'BAMBOOHR'
  | 'ICIMS'
  | 'RIPPLING'
  | 'TALEO'
  | 'JOBVITE'
  | 'RECRUITEE'
  | 'INDEED'
  | 'WELLFOUND'
  | 'NAUKRI'
  | 'INTERNSHALA'
  | 'DARWINBOX'
  | 'ZOHO_RECRUIT'
  | 'KEKA'
  | 'GREYTHR'
  | 'FRESHTEAM'
  | 'TURBOHIRE'
  | 'PYJAMAHR'
  | 'SKILLATE'
  | 'ZIMYO'
  | 'FOUNDIT'
  | 'UNSTOP'
  | 'CUTSHORT'
  | 'HIRIST'
  | 'INSTAHYRE'
  | 'SUPERSET'
  | 'ORACLE_RECRUITING'
  | 'SUCCESSFACTORS'
  | 'EIGHTFOLD'
  | 'APNA'
  | 'SHINE'
  | 'BREEZY'
  | 'JAZZHR'
  | 'PINPOINT'
  | 'TEAMTAILOR'
  | 'GEM'
  | 'GOOGLE_FORMS'
  | 'GENERIC'
  | 'UNKNOWN';

export type ApplicationStatus =
  | 'SAVED'
  | 'SHORTLISTED'
  | 'READY_TO_APPLY'
  | 'AWAITING_APPROVAL'
  | 'APPLIED'
  | 'INTERVIEW'
  | 'ASSESSMENT'
  | 'REJECTED'
  | 'OFFER'
  | 'WITHDRAWN';

export type UserRole = 'USER' | 'RECRUITER' | 'ADMIN';

export type JobApplicationMode = 'EXTERNAL_PORTAL' | 'OUR_PLATFORM';

export type AuthProvider = 'LOCAL' | 'GOOGLE';

export type PlanCode = 'FREE' | 'STARTER' | 'PRO' | 'MAX';

export type BillingCycle = 'MONTHLY' | 'YEARLY' | 'THREE_MONTH_PASS';

export type SubscriptionStatus = 'ACTIVE' | 'PAST_DUE' | 'CANCELLED' | 'EXPIRED';

export type PaymentStatus = 'PENDING' | 'COMPLETED' | 'FAILED' | 'REFUNDED';

export interface UserSummary {
  id: string;
  email: string;
  role?: UserRole;
  authProvider?: AuthProvider;
  displayName?: string | null;
  avatarUrl?: string | null;
  companyDomain?: string | null;
  companyName?: string | null;
  activePlanCode?: PlanCode;
  subscriptionEndsAt?: string | null;
  deletionRequestedAt?: string | null;
  scheduledDeletionAt?: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface PricingTierDto {
  planCode: Exclude<PlanCode, 'FREE'>;
  name: string;
  tagline: string;
  popular?: boolean;
  monthlyInr: number;
  yearlyInr: number;
  threeMonthPassInr: number;
  features: string[];
}

export interface SubscriptionDto {
  id: string;
  userId: string;
  planCode: PlanCode;
  billingCycle: BillingCycle;
  status: SubscriptionStatus;
  amountInr: number;
  startsAt: string;
  endsAt: string;
  autoRenew: boolean;
  createdAt: string;
}

export interface PaymentTransactionDto {
  id: string;
  userId: string;
  subscriptionId?: string | null;
  gateway: string;
  planCode: PlanCode;
  billingCycle: BillingCycle;
  amountInr: number;
  currency: string;
  status: PaymentStatus;
  gatewayOrderId: string;
  gatewayPaymentId?: string | null;
  receipt?: string | null;
  createdAt: string;
}

export interface AiKeySummaryDto {
  hasGeminiKey: boolean;
  geminiMasked?: string;
  geminiModel?: string;
  hasGroqKey: boolean;
  groqMasked?: string;
  groqModel?: string;
  hasNvidiaKey: boolean;
  nvidiaMasked?: string;
  nvidiaModel?: string;
  hasOpenaiKey: boolean;
  openaiMasked?: string;
  openaiModel?: string;
  openaiBaseUrl?: string;
  hasAnyCustomKey: boolean;
  usePersonalKeysOnly: boolean;
}

export interface UserSettingsDto {
  automationMode: AutomationMode;
  aiProvider: string;
  preferences?: (Record<string, unknown> & { aiKeySummary?: AiKeySummaryDto }) | null;
}

export interface AuthTokensResponse {
  accessToken: string;
  refreshToken: string;
  user: UserSummary;
  settings?: UserSettingsDto;
  isNewUser?: boolean;
}

export interface CandidatePreferences {
  preferredJobLocations?: string[];
  preferredEmploymentTypes?: string[];
  preferredWorkModes?: string[];
  targetRoles?: string[];
  workAuthorization?: string;
  /** Structured screening answers (yes/no style questions must never be free text). */
  screening?: ScreeningAnswers;
  /** Additional personal info beyond fullName (used as Legal Name), email, and phone. */
  personal?: PersonalDetails;
  /** Structured address parts (falls back to profile.location when blank). */
  address?: AddressDetails;
  /** Optional EEO self-identification values; defaults to decline / prefer not to say. */
  eeo?: EeoAnswers;
  /** Additional social links beyond LinkedIn, GitHub, and Portfolio / Website. */
  links?: SocialLinks;
  /** Extra application defaults (skills already live on profile.skills; currentDate is computed live). */
  other?: OtherAutofillDetails;
  /** Field keys the user deselected from autofilling (missing/empty = all fields enabled). */
  autofillDisabledFields?: string[];
  /** How the candidate likes to sound in generated writing. */
  writing?: WritingProfile;
  /** Job-search dealbreakers and money / company preferences used by matching. */
  search?: SearchPreferences;
  /** Marks, batch and backlog details used by the eligibility checker. */
  academics?: AcademicProfile;
}

export interface PersonalDetails {
  middleName?: string;
  preferredName?: string;
  phoneType?: 'Mobile' | 'Home' | 'Work' | '';
  username?: string;
  /** YYYY-MM-DD */
  birthday?: string;
}

export interface AddressDetails {
  streetAddress?: string;
  city?: string;
  state?: string;
  country?: string;
  postalCode?: string;
}

export interface EeoAnswers {
  gender?: string;
  ethnicity?: string;
  hispanic?: 'yes' | 'no' | 'decline';
  veteranStatus?: string;
  armedForces?: string;
  disability?: string;
  lgbt?: string;
}

export interface SocialLinks {
  twitterUrl?: string;
  behanceUrl?: string;
  dribbbleUrl?: string;
  otherWebsites?: string[];
}

export interface OtherAutofillDetails {
  languages?: string[];
  defaultSource?: string;
  referredBy?: string;
}

export type CompanyType = 'MNC' | 'PRODUCT' | 'SERVICE' | 'STARTUP' | 'GOVT';

export interface SearchPreferences {
  /** Annual minimum, same currency as the job (INR for India roles). */
  minSalary?: number;
  /** Monthly minimum stipend for internships. */
  minStipend?: number;
  /** Jobs whose title or opening text contains any of these are never recommended. */
  excludeKeywords?: string[];
  excludeCompanies?: string[];
  /** Only show jobs in preferred locations (plus remote when allowed). */
  onlyPreferredLocations?: boolean;
  companyTypes?: CompanyType[];
  /** Hide unpaid internships. */
  paidInternshipsOnly?: boolean;
}

export interface AcademicProfile {
  batchYear?: number;
  degree?: string;
  branch?: string;
  /** On a 10 point scale. */
  cgpa?: number;
  tenthPercent?: number;
  twelfthPercent?: number;
  activeBacklogs?: number;
}

export type WritingVoice = 'professional' | 'friendly' | 'direct' | 'warm-concise';

export interface WritingProfile {
  voice?: WritingVoice;
  headline?: string;
  /** 2-3 sentences in the candidate's own words. */
  aboutMe?: string;
  /** Why the candidate is looking / what they want next. */
  careerGoal?: string;
  industriesOfInterest?: string[];
  /** Appended to emails and letters, e.g. "Arjun Rao | +91... | linkedin.com/in/..." */
  signature?: string;
  /** Up to 3 short past messages or answers the candidate is proud of; used as a style reference. */
  sampleWriting?: string[];
  bannedPhrases?: string[];
}

export interface ScreeningAnswers {
  requiresSponsorship?: 'yes' | 'no';
  authorizedToWork?: 'yes' | 'no';
  authorizedToWorkUS?: 'yes' | 'no';
  authorizedToWorkCanada?: 'yes' | 'no';
  willingToRelocate?: 'yes' | 'no';
  remotePreference?: 'remote' | 'hybrid' | 'onsite' | 'flexible';
  earliestStartDate?: string;
  salaryCurrency?: string;
  salaryMin?: number;
  salaryMax?: number;
  /** EEO style questions: default is to decline. */
  eeoDefault?: 'decline' | 'answer';
}

export interface EducationDto {
  id?: string;
  institution: string;
  degree: string;
  fieldOfStudy?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  grade?: string | null;
}

export interface ExperienceDto {
  id?: string;
  company: string;
  designation: string;
  employmentType?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  isCurrent?: boolean;
  description?: string | null;
}

export interface ProfileSkillDto {
  name: string;
  proficiency?: string | null;
  yearsOfExperience?: number | null;
}

export interface ProjectDto {
  id?: string;
  title: string;
  description?: string | null;
  technologies?: string[];
  projectUrl?: string | null;
}

export interface CertificationDto {
  id?: string;
  name: string;
  issuer?: string | null;
  issueDate?: string | null;
  expiryDate?: string | null;
  credentialUrl?: string | null;
}

export interface AchievementDto {
  id?: string;
  title: string;
  description?: string | null;
  date?: string | null;
}

export interface CandidateProfileDto {
  id: string;
  userId: string;
  fullName: string;
  email?: string | null;
  phone?: string | null;
  location?: string | null;
  linkedinUrl?: string | null;
  githubUrl?: string | null;
  portfolioUrl?: string | null;
  currentDesignation?: string | null;
  experienceYears?: number | null;
  expectedSalary?: string | null;
  noticePeriod?: string | null;
  preferences?: CandidatePreferences | null;
  isDefault: boolean;
  educations?: EducationDto[];
  experiences?: ExperienceDto[];
  skills?: ProfileSkillDto[];
  projects?: ProjectDto[];
  certifications?: CertificationDto[];
  achievements?: AchievementDto[];
  createdAt?: string;
  updatedAt?: string;
}

export interface ParsedResumeData {
  fullName?: string;
  email?: string;
  phone?: string;
  location?: string;
  currentDesignation?: string;
  linkedinUrl?: string;
  githubUrl?: string;
  portfolioUrl?: string;
  skills: string[];
  experienceYears?: number;
  summary?: string;
  educations: EducationDto[];
  experiences: ExperienceDto[];
  projects?: ProjectDto[];
  certifications?: string[];
  achievements?: string[];
  /** "ai" when an LLM read the resume (and the result was checked against the text), "rules" for the offline parser. */
  parsedBy?: 'ai' | 'rules';
}

export interface ResumeDto {
  id: string;
  userId: string;
  profileId?: string | null;
  fileName: string;
  storagePath?: string;
  fileType: string;
  fileSize: number;
  parsedText?: string | null;
  parsedData?: ParsedResumeData | null;
  parseStatus: ResumeParseStatus;
  isDefault: boolean;
  /** ORIGINAL (uploaded), TAILORED (rewritten for one job) or GENERATED (rendered from parsed data). */
  kind?: 'ORIGINAL' | 'TAILORED' | 'GENERATED' | string;
  parentResumeId?: string | null;
  jobId?: string | null;
  version?: number;
  fileBase64?: string;
  createdAt: string;
  updatedAt: string;
}

export type CustomQuestionType =
  | 'SHORT_TEXT'
  | 'PARAGRAPH'
  | 'MULTIPLE_CHOICE'
  | 'CHECKBOXES'
  | 'DROPDOWN'
  | 'LINEAR_SCALE'
  | 'YES_NO'
  | 'DATE'
  | 'LINK'
  | 'NUMBER';

export interface CustomQuestionField {
  id: string;
  label: string;
  description?: string;
  type: CustomQuestionType;
  required: boolean;
  options?: string[];
  allowOther?: boolean;
  scaleMin?: number;
  scaleMax?: number;
  scaleMinLabel?: string;
  scaleMaxLabel?: string;
  placeholder?: string;
}

export type JobApprovalStatus = 'APPROVED' | 'PENDING_APPROVAL' | 'REJECTED';

export interface JobDetails {
  externalJobId?: string;
  companyName: string;
  title: string;
  description: string;
  location?: string;
  employmentType?: string;
  /** Derived from the posting: INTERNSHIP, FULL_TIME, PART_TIME, CONTRACT or UNKNOWN. */
  jobType?: string | null;
  /** INTERN, FRESHER, JUNIOR, MID, SENIOR or UNKNOWN. */
  careerLevel?: string | null;
  minExperience?: number | null;
  maxExperience?: number | null;
  fresherFriendly?: boolean;
  workMode?: string;
  salaryMin?: number;
  salaryMax?: number;
  currency?: string;
  applicationUrl: string;
  sourcePlatform: JobSourceType;
  atsPlatform?: string | null;
  applicationMode?: JobApplicationMode;
  recruiterUserId?: string | null;
  customQuestions?: CustomQuestionField[] | null;
  postedAt?: string;
  expiresAt?: string | null;
  isBoardActive?: boolean;
  approvalStatus?: JobApprovalStatus;
  approvalNotes?: string | null;
  approvedAt?: string | null;
  syncGroup?: string | null;
  communityFillCount?: number;
  lastFilledAt?: string | null;
  capturedViaExtension?: boolean;
  metadata?: Record<string, unknown>;
}

export interface JobDto extends JobDetails {
  id: string;
  sourceId: string;
  createdAt: string;
  updatedAt: string;
  match?: JobMatchDto | null;
}

export interface MatchScoreBreakdown {
  skillsScore: number;
  experienceScore: number;
  locationScore: number;
  employmentPreferenceScore: number;
  /** Title / role family fit. */
  roleScore?: number;
  /** How recently the job was posted. */
  freshnessScore?: number;
  /** Salary / stipend against the candidate's minimum. */
  salaryScore?: number;
  weights: {
    skills: number;
    experience: number;
    location: number;
    employmentPreference: number;
    role?: number;
    freshness?: number;
    salary?: number;
  };
}

export type MatchReasonTone = 'good' | 'warn' | 'bad';
export interface MatchReason {
  tone: MatchReasonTone;
  text: string;
}
export type MatchConfidence = 'HIGH' | 'MEDIUM' | 'LOW';

export interface JobMatchDto {
  id?: string;
  jobId: string;
  profileId: string;
  matchScore: number;
  matchedSkills: string[];
  missingSkills: string[];
  experienceCompatibility: string;
  locationCompatibility: string;
  scoreBreakdown: MatchScoreBreakdown;
  explanation: string;
  /** Short why-chips: what matched, what is missing, what to watch for. */
  reasons?: MatchReason[];
  /** How much to trust the score (a thin job description gives LOW). */
  confidence?: MatchConfidence;
  /** Skills worth adding to the resume for this job, with a suggested line. */
  resumeGaps?: Array<{ skill: string; suggestion: string }>;
}

export type FormFieldType =
  | 'text'
  | 'email'
  | 'tel'
  | 'url'
  | 'number'
  | 'textarea'
  | 'select'
  | 'radio'
  | 'checkbox'
  | 'file'
  | 'date';

export interface FormField {
  id: string;
  name: string;
  label: string;
  type: FormFieldType;
  required: boolean;
  placeholder?: string;
  options?: string[];
  /** The site's own length limit for this field. */
  maxLength?: number;
  semanticKey?: string;
  currentValue?: string | boolean;
  selectorHint?: string;
}

export interface FormSchema {
  platform: ATSPlatform;
  formAction?: string;
  screenText?: string;
  fields: FormField[];
  customQuestions: FormField[];
  hasCaptcha: boolean;
  requiresAuth: boolean;
}

export interface FieldFillDetail {
  fieldId: string;
  label: string;
  value: string | boolean;
  status: 'FILLED' | 'NEEDS_REVIEW' | 'MISSING_DATA' | 'UNSUPPORTED';
  reason?: string;
}

export interface FillResult {
  platform: ATSPlatform;
  filledCount: number;
  totalFields: number;
  details: FieldFillDetail[];
  missingFields: string[];
  warnings: string[];
}

export interface ValidationResult {
  valid: boolean;
  missingRequiredFields: string[];
  warnings: string[];
}

export interface SubmissionResult {
  submitted: boolean;
  mode: AutomationMode;
  status: 'SUBMITTED' | 'AWAITING_APPROVAL' | 'MANUAL_REQUIRED' | 'BLOCKED';
  externalApplicationId?: string;
  message: string;
}

export interface StepAdvanceResult {
  advanced: boolean;
  atFinalReview?: boolean;
  reason?: string;
}

export interface FormStatusResult {
  ready: boolean;
  stepSignature: string;
  atFinalReview?: boolean;
  error?: string;
}

export interface TriggerActionResult {
  triggered: boolean;
  atFinalReview?: boolean;
  error?: string;
}

export interface AutofillDocumentFile {
  fileName: string;
  fileType?: string;
  fileBase64: string;
}

export interface AutofillExtraFiles {
  coverLetter?: AutofillDocumentFile | null;
}

export interface ATSAdapter {
  readonly platform: ATSPlatform;
  readonly displayName: string;
  readonly supportsAutoSubmit: boolean;
  detect(url: string, doc?: Document): Promise<boolean>;
  prepareForm?(doc?: Document): Promise<boolean>;
  getFormStatus?(doc?: Document): FormStatusResult;
  triggerApply?(doc?: Document): TriggerActionResult;
  triggerNextStep?(doc?: Document): TriggerActionResult;
  extractJobDetails(url: string, doc?: Document): Promise<JobDetails>;
  detectForm(doc?: Document, inspectOptions?: boolean): Promise<FormSchema>;
  fillApplication(
    profile: CandidateProfileDto,
    resume: ResumeDto | null,
    answers?: Record<string, string>,
    doc?: Document,
    onResolveOption?: (label: string, targetValue: string, options: string[]) => Promise<string | null>,
    extraFiles?: AutofillExtraFiles,
  ): Promise<FillResult>;
  advanceToNextStep?(doc?: Document): Promise<StepAdvanceResult>;
  validateForm(doc?: Document): Promise<ValidationResult>;
  submitApplication(
    mode: AutomationMode,
    explicitUserApproval: boolean,
    doc?: Document,
  ): Promise<SubmissionResult>;
}

export interface GeneratedAnswerResult {
  question: string;
  suggestedAnswer: string | null;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  missingInformation: string[];
  groundedFacts: string[];
  requiresUserInput: boolean;
  /** v2 engine metadata (all optional so older clients keep working). */
  questionKind?: string;
  source?: 'structured' | 'llm' | 'fallback' | 'skipped' | 'bank';
  outline?: string[];
}

export interface ApplicationAnswerDto {
  id: string;
  applicationId: string;
  question: string;
  questionType: string;
  answer: string;
  generatedByAi: boolean;
  userApproved: boolean;
  createdAt: string;
}

export interface ApplicationEventDto {
  id: string;
  applicationId: string;
  eventType: string;
  eventData?: Record<string, unknown> | null;
  createdAt: string;
}

export interface ApplicationDto {
  id: string;
  userId: string;
  profileId: string;
  jobId: string;
  resumeId?: string | null;
  status: ApplicationStatus;
  applicationUrl: string;
  sourcePlatform: string;
  notes?: string | null;
  followUpAt?: string | null;
  interviewDetails?: Record<string, unknown> | null;
  submittedAt?: string | null;
  externalApplicationId?: string | null;
  createdAt: string;
  updatedAt: string;
  job?: JobDto;
  resume?: ResumeDto | null;
  answers?: ApplicationAnswerDto[];
  events?: ApplicationEventDto[];
}

export interface ATSSupportedPlatform {
  platform: ATSPlatform;
  name: string;
  supportsPublicJobSync: boolean;
  supportsAutofill: boolean;
  supportsRestrictedAutoSubmit: boolean;
  notes: string;
}

export interface TailorQuotaDto {
  planCode: PlanCode;
  hasCustomKey?: boolean;
  isUnlimited: boolean;
  usedToday: number;
  dailyLimit: number | null;
  remaining: number | null;
  upgradeRequired: boolean;
  jobId?: string | null;
  jobTailorCount?: number;
  jobRegenerationsUsed?: number;
  jobRegenerationsLimit?: number | null;
  jobRegenerationsRemaining?: number | null;
  canTailorForThisJob?: boolean;
  jobRegenLimitReached?: boolean;
}

export type EmailToolsQuotaDto = TailorQuotaDto;

export interface AutofillQuotaDto {
  planCode: PlanCode;
  isUnlimited: boolean;
  hasCustomKey: boolean;
  unlimitedReason: 'PRO_OR_MAX' | 'BYOK_KEY' | null;
  /** Whether `usedCount` and `limit` are for today or for the life of the account. */
  period?: 'total' | 'day';
  usedCount: number;
  limit: number | null;
  remaining: number | null;
  upgradeRequired: boolean;
  alreadyFilledJob?: boolean;
}

export type EmailVerifyStatus = 'valid' | 'invalid' | 'risky' | 'unknown';

export interface EmailVerifyChecks {
  syntax: boolean;
  mx: boolean | null;
  spf?: boolean | null;
  dmarc?: boolean | null;
  dmarcPolicy?: 'none' | 'quarantine' | 'reject' | null;
  disposable: boolean;
  roleBased: boolean;
  freeProvider: boolean;
  catchAll: boolean | null;
  smtp: 'accepted' | 'rejected' | 'unknown' | 'skipped';
}

export interface EmailVerifyResultDto {
  email: string;
  status: EmailVerifyStatus;
  reasons: string[];
  checks: EmailVerifyChecks;
  provider: string | null;
  suggestion?: string;
  confidence?: number;
  /** The one-line answer for end users: will an email sent to this address arrive? */
  deliverable: 'yes' | 'likely' | 'no' | 'unsure';
  verdict: string;
  /** Direct answer to whether the receiving server accepts incoming mail for this address (null when blocked/inconclusive). */
  acceptsMail?: boolean | null;
  /** True when the mailbox exists but the server returned 452/552 (over quota / full). */
  mailboxFull?: boolean;
  /** Raw SMTP status code from the mail server when probed (e.g. 250, 550, 450). */
  smtpCode?: number | null;
  /** Cleaned one-line diagnostic message from the mail server. */
  smtpDiagnostic?: string | null;
  /** Reason SMTP verification could not confirm existence directly. */
  blockedReason?: 'ip_policy' | 'greylisted' | 'rate_limited' | null;
  /** MX host that answered the live SMTP probe (e.g. smtp.google.com). */
  mxHost?: string | null;
  /** Side-by-side control probe result for a random nonexistent address on the same domain (catch-all proof). */
  controlProbe?: {
    email: string;
    code: number | null;
    result: 'accepted' | 'rejected' | 'unknown';
    diagnostic: string | null;
  } | null;
  /** Public-web or Gravatar evidence used when the mail server alone could not confirm the mailbox. */
  evidence?: string[];
  verifiedBy: 'builtin' | 'api';
}

export interface EmailDomainFoundDto {
  email: string;
  status: EmailVerifyStatus;
  source: 'website' | 'pattern';
  confidence: number;
  sourceUrl?: string;
  name?: string;
}

export interface EmailDomainSearchResultDto {
  domain: string;
  organization?: string;
  pattern?: string;
  acceptAll: boolean;
  pagesScanned: number;
  emails: EmailDomainFoundDto[];
  notes: string[];
}

export type AutoApplyResumeMode ='DEFAULT' | 'SELECTED' | 'TAILORED';

export type AutoApplyQueueStatus =
  | 'QUEUED'
  | 'RUNNING'
  | 'FILLED'
  | 'NEEDS_USER'
  | 'APPLIED'
  | 'FAILED'
  | 'SKIPPED';

export interface AutoApplyQueueItemDto {
  id: string;
  userId: string;
  jobId: string;
  profileId?: string | null;
  resumeMode: AutoApplyResumeMode;
  resumeId?: string | null;
  tailoredResumeId?: string | null;
  status: AutoApplyQueueStatus;
  position: number;
  filledCount: number;
  totalFields: number;
  missingFields?: string[] | null;
  warnings?: string[] | null;
  tabUrl?: string | null;
  errorMessage?: string | null;
  usedNormalFallback: boolean;
  upgradeSuggested: boolean;
  startedAt?: string | null;
  completedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  job?: JobDto;
  profile?: { id: string; fullName: string; email: string } | null;
  resume?: ResumeDto | null;
  tailoredResume?: ResumeDto | null;
}
