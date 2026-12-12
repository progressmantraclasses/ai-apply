import { MatchingService } from '../src/matching/matching.module';
import { AIService } from '../src/ai/ai.module';
import { FallbackAIProvider, MockAIProvider, type AIProvider } from '../src/ai/ai-provider';
import {
  extractDecryptedAiKeys,
  mergeEncryptedAiKeys,
  sanitizeSettingsForClient,
} from '../src/common/ai-keys.util';
import type { PrismaService } from '../src/prisma/prisma.module';
import type { ProfilesService } from '../src/profiles/profiles.module';

describe('MatchingService & MockAIProvider', () => {
  const service = new MatchingService(
    {} as PrismaService,
    {} as ProfilesService,
    {} as AIService,
  );

  it('computes transparent weighted match score with matched and missing skills', () => {
    const result = service.computeTransparentScore({
      candidateSkills: ['React', 'TypeScript', 'Node.js', 'PostgreSQL'],
      candidateExperienceYears: 4,
      candidateLocation: 'San Francisco, CA',
      preferences: {
        preferredJobLocations: ['Remote', 'San Francisco, CA'],
        preferredWorkModes: ['Remote'],
        preferredEmploymentTypes: ['Full-time'],
      },
      jobTitle: 'Full-Stack Engineer',
      companyName: 'Acme',
      jobDescription:
        'Looking for 3+ years of experience with React, TypeScript, Node.js, PostgreSQL, Kubernetes, and Terraform.',
      jobLocation: 'Remote',
      jobEmploymentType: 'Full-time',
      jobWorkMode: 'Remote',
    });

    expect(result.matchedSkills).toEqual(
      expect.arrayContaining(['React', 'TypeScript', 'Node.js', 'PostgreSQL']),
    );
    expect(result.missingSkills).toEqual(
      expect.arrayContaining(['Kubernetes', 'Terraform']),
    );
    expect(result.matchScore).toBeGreaterThan(70);
    expect(result.matchScore).toBeLessThan(95);
    expect(result.scoreBreakdown.skillsScore).toBe(67);
  });

  it('never fabricates missing salary or work authorization in MockAIProvider', async () => {
    const ai = new MockAIProvider();
    const res = await ai.generateAnswer({
      question: 'What is your expected salary?',
      profile: {
        id: 'p1',
        userId: 'u1',
        fullName: 'Alex Rivera',
        isDefault: true,
        expectedSalary: null,
        skills: [{ name: 'TypeScript' }],
      },
    });

    expect(res.data.suggestedAnswer).toBeNull();
    expect(res.data.requiresUserInput).toBe(true);
    expect(res.data.missingInformation).toContain('expectedSalary');
  });

  it('falls back from Gemini to Groq when primary provider hits rate limit or errors', async () => {
    const failingGemini: AIProvider = {
      providerName: 'gemini',
      modelName: 'gemini-3.5-flash',
      isConfigured: () => true,
      generateAnswer: jest.fn().mockRejectedValue(new Error('Gemini HTTP 429: rate limit')),
      analyzeJob: jest.fn(),
      summarizeMatch: jest.fn(),
      parseResumeText: jest.fn(),
      mapFullForm: jest.fn(),
      selectBestOption: jest.fn(),
      generateOutreach: jest.fn(),
      generateJson: jest.fn(),
    };
    const workingGroq: AIProvider = {
      providerName: 'groq',
      modelName: 'llama-3.3-70b-versatile',
      isConfigured: () => true,
      generateAnswer: jest.fn().mockResolvedValue({
        provider: 'groq',
        model: 'llama-3.3-70b-versatile',
        data: {
          question: 'Years of React experience?',
          suggestedAnswer: '5 years',
          confidence: 'HIGH',
          missingInformation: [],
          groundedFacts: ['Experience years: 5'],
          requiresUserInput: false,
        },
      }),
      analyzeJob: jest.fn(),
      summarizeMatch: jest.fn(),
      parseResumeText: jest.fn(),
      mapFullForm: jest.fn(),
      selectBestOption: jest.fn(),
      generateOutreach: jest.fn(),
      generateJson: jest.fn(),
    };

    const chain = new FallbackAIProvider([failingGemini, workingGroq, new MockAIProvider()]);
    const result = await chain.generateAnswer({
      question: 'Years of React experience?',
      profile: { id: 'p1', userId: 'u1', fullName: 'Alex', isDefault: true },
    });

    expect(failingGemini.generateAnswer).toHaveBeenCalledTimes(1);
    expect(result.provider).toBe('groq');
    expect(result.data.suggestedAnswer).toBe('5 years');
  });

  it('resolves mismatched dropdown options (B.Tech, CSE, and unknown school -> Other)', async () => {
    const ai = new MockAIProvider();
    const deg = await ai.selectBestOption({
      label: 'Degree',
      desiredValue: 'B.Tech',
      options: ['High School', "Bachelor's Degree", "Master's Degree", 'PhD'],
    });
    expect(deg.data.selectedOption).toBe("Bachelor's Degree");

    const disc = await ai.selectBestOption({
      label: 'Discipline',
      desiredValue: 'CSE',
      options: ['Mechanical Engineering', 'Computer Science', 'Other'],
    });
    expect(disc.data.selectedOption).toBe('Computer Science');

    const school = await ai.selectBestOption({
      label: 'School',
      desiredValue: 'My Unlisted Local College',
      options: ['MIT', 'Stanford University', 'Other'],
    });
    expect(school.data.selectedOption).toBe('Other');
  });

  it('counts internships separately from total experience years in MockAIProvider and option selection', async () => {
    const ai = new MockAIProvider();

    const fresherZero = {
      id: 'p0',
      userId: 'u1',
      fullName: 'Riya Sharma',
      isDefault: true,
      experienceYears: 0,
      experiences: [],
    };
    const zeroInternRes = await ai.generateAnswer({
      question: 'How many internships have you completed?',
      profile: fresherZero,
    });
    expect(zeroInternRes.data.suggestedAnswer).toBe('0');

    const fresherFour = {
      id: 'p4',
      userId: 'u1',
      fullName: 'Shivam Tiwari',
      isDefault: true,
      experienceYears: 0,
      experiences: [
        { company: 'A', designation: 'Backend Intern', employmentType: 'Internship' },
        { company: 'B', designation: 'Software Intern', employmentType: 'Internship' },
        { company: 'C', designation: 'Developer', employmentType: 'Internship' },
        { company: 'D', designation: 'ML Intern', employmentType: null },
      ],
    };
    const fourInternRes = await ai.generateAnswer({
      question: 'Internship experience',
      profile: fresherFour,
    });
    expect(fourInternRes.data.suggestedAnswer).toBe('4');

    const totalExpRes = await ai.generateAnswer({
      question: 'Years of full-time work experience?',
      profile: fresherFour,
    });
    expect(totalExpRes.data.suggestedAnswer).toBe('0');

    const bucketPick = await ai.selectBestOption({
      label: 'Number of internships',
      desiredValue: '',
      options: ['0', '1', '2', '3', '4+'],
      profile: fresherFour,
    });
    expect(bucketPick.data.selectedOption).toBe('4+');

    const yesNoPick = await ai.selectBestOption({
      label: 'Have you completed any internships?',
      desiredValue: '',
      options: ['Yes', 'No'],
      profile: fresherFour,
    });
    expect(yesNoPick.data.selectedOption).toBe('Yes');

    const zeroOptionPick = await ai.selectBestOption({
      label: 'How many internships have you completed?',
      desiredValue: '0',
      options: ['10+', '1-2', 'None'],
      profile: fresherZero,
    });
    expect(zeroOptionPick.data.selectedOption).toBe('None');
  });

  it('encrypts, masks, and routes per-user BYOK AI API keys cleanly without exposing secrets', () => {
    const prefs = mergeEncryptedAiKeys(
      {},
      {
        geminiApiKey: 'AIzaTestUserSecretKey9876',
        geminiModel: 'gemini-2.5-flash',
        groqApiKey: 'gsk_userSecretGroqKey1234',
        usePersonalKeysOnly: true,
      },
    );

    const decrypted = extractDecryptedAiKeys(prefs);
    expect(decrypted.geminiApiKey).toBe('AIzaTestUserSecretKey9876');
    expect(decrypted.groqApiKey).toBe('gsk_userSecretGroqKey1234');
    expect(decrypted.usePersonalKeysOnly).toBe(true);

    const sanitized = sanitizeSettingsForClient({
      automationMode: 'APPROVAL',
      aiProvider: 'auto',
      preferences: prefs,
    });
    expect(JSON.stringify(sanitized)).not.toContain('AIzaTestUserSecretKey9876');
    expect(JSON.stringify(sanitized)).not.toContain('gsk_userSecretGroqKey1234');
    const summary = (sanitized?.preferences as { aiKeySummary?: Record<string, unknown> })?.aiKeySummary;
    expect(summary?.hasGeminiKey).toBe(true);
    expect(summary?.geminiMasked).toBe('AIza••••9876');
    expect(summary?.hasGroqKey).toBe(true);

    // Personal-keys-only mode with empty user keys never falls back to server env keys
    const aiSvc = new AIService({} as PrismaService, {} as ProfilesService);
    const strictEmpty = aiSvc.getProvider('auto', { usePersonalKeysOnly: true });
    expect(strictEmpty.providerName).toBe('mock');

    // When user adds their own Gemini key, it becomes the active provider
    const withUserKey = aiSvc.getProvider('auto', {
      geminiApiKey: 'AIzaTestUserSecretKey9876',
      usePersonalKeysOnly: true,
    });
    expect(withUserKey.providerName).toBe('gemini');
  });
});
