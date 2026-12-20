import React, { useEffect, useRef, useState } from 'react';
import type {
  ATSPlatform,
  AuthTokensResponse,
  AutomationMode,
  CandidateProfileDto,
  FillResult,
  FormSchema,
  GeneratedAnswerResult,
  JobDetails,
  JobDto,
  JobMatchDto,
  ResumeDto,
  TailorQuotaDto,
  UserSettingsDto,
  UserSummary,
} from '@applypilot/shared-types';
import { clearTokens, extensionApi, getTokens, saveTokens } from '../lib/api';
import { linkedInCall, linkedInTabId } from './linkedin-bridge';
import { OutreachScreen, type ChatInfo, type ComposeOutcome } from './OutreachScreen';

type Screen =
  | 'LOGIN'
  | 'DASHBOARD'
  | 'JOB_DETECTED'
  | 'MATCH_DETAILS'
  | 'AUTOFILL_ASSISTANT'
  | 'AI_QA'
  | 'OUTREACH'
  | 'REVIEW'
  | 'COMPLETED'
  | 'UNSUPPORTED';

interface InspectResponse {
  supported: boolean;
  platform: ATSPlatform;
  displayName?: string;
  supportsAutoSubmit?: boolean;
  url?: string;
  jobDetails?: JobDetails;
  formSchema?: FormSchema;
}

export function App() {
  const [screen, setScreen] = useState<Screen>('LOGIN');
  const [user, setUser] = useState<UserSummary | null>(null);
  const [settings, setSettings] = useState<UserSettingsDto | null>(null);
  const [profiles, setProfiles] = useState<CandidateProfileDto[]>([]);
  const [resumes, setResumes] = useState<ResumeDto[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState<string>('');
  const [selectedResumeId, setSelectedResumeId] = useState<string>('');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [loginMethod, setLoginMethod] = useState<'password' | 'otp'>('password');
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpFullName, setOtpFullName] = useState('');
  const [otpDevHint, setOtpDevHint] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [inspected, setInspected] = useState<InspectResponse | null>(null);
  const [savedJob, setSavedJob] = useState<JobDto | null>(null);
  const [matchResult, setMatchResult] = useState<JobMatchDto | null>(null);
  const [tailoring, setTailoring] = useState(false);
  const [tailorQuota, setTailorQuota] = useState<TailorQuotaDto | null>(null);
  const [tailorLimitHit, setTailorLimitHit] = useState(false);
  const [tailoredResult, setTailoredResult] = useState<{
    resume: ResumeDto;
    changes: Array<{ section: string; label: string; before: string; after: string }>;
    rejected: string[];
    provider: string;
    model: string;
  } | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [aiProviderUsed, setAiProviderUsed] = useState<string>('');
  const [fillResult, setFillResult] = useState<FillResult | null>(null);
  const [submissionMessage, setSubmissionMessage] = useState<string>('');
  const [aiQuestion, setAiQuestion] = useState<string>('');
  const [aiAnswerResult, setAiAnswerResult] = useState<
    (GeneratedAnswerResult & { provider?: string; model?: string }) | null
  >(null);
  const [chatMessages, setChatMessages] = useState<
    Array<{
      id: string;
      role: 'user' | 'assistant';
      content: string;
      provider?: string;
      model?: string;
      missingData?: string[];
    }>
  >([]);
  const [copiedAnswer, setCopiedAnswer] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const loadWorkspace = async () => {
    const [me, profs, resList, quota] = await Promise.all([
      extensionApi<UserSummary & { settings?: UserSettingsDto }>('/auth/me'),
      extensionApi<CandidateProfileDto[]>('/profiles'),
      extensionApi<ResumeDto[]>('/resumes'),
      extensionApi<TailorQuotaDto>('/resumes/tailor-quota').catch(() => null),
    ]);
    setUser(me);
    if (me.settings) setSettings(me.settings);
    if (quota) setTailorQuota(quota);
    setProfiles(profs);
    setResumes(resList);
    const defProfile = profs.find((p) => p.isDefault) ?? profs[0];
    const defResume = resList.find((r) => r.isDefault) ?? resList[0];
    if (defProfile) setSelectedProfileId(defProfile.id);
    if (defResume) setSelectedResumeId(defResume.id);
    setScreen('DASHBOARD');
  };

  useEffect(() => {
    (async () => {
      const { accessToken } = await getTokens();
      if (!accessToken) {
        setScreen('LOGIN');
        return;
      }
      try {
        await loadWorkspace();
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (/failed to fetch|networkerror|err_connection/i.test(msg)) {
          const apiBase = process.env.VITE_API_URL || 'http://localhost:4000/api/v1';
          setError(`Cannot connect to ApplyJobs API (${apiBase}). Ensure the API server is reachable.`);
        }
        setScreen('LOGIN');
      }
    })();
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const endpoint = authMode === 'register' ? '/auth/register' : '/auth/login';
      const body =
        authMode === 'register'
          ? { email, password, ...(otpFullName.trim() ? { fullName: otpFullName.trim() } : {}) }
          : { email, password };
      const res = await extensionApi<AuthTokensResponse>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
        skipAuth: true,
      });
      await saveTokens(res.accessToken, res.refreshToken);
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setBusy(false);
    }
  };

  const handleRequestOtp = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    setStatusLog('');
    setBusy(true);
    try {
      const res = await extensionApi<{
        sent: boolean;
        email: string;
        existingAccount: boolean;
        delivery: 'SMTP' | 'RESEND' | 'CONSOLE_DEV';
        devOtp?: string;
      }>('/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim(), purpose: authMode }),
        skipAuth: true,
      });
      setOtpSent(true);
      setOtpDevHint(res.devOtp ?? null);
      setStatusLog(
        res.delivery === 'CONSOLE_DEV'
          ? `6-digit OTP generated for ${res.email}`
          : `6-digit OTP sent to ${res.email}. Check inbox, Promotions, or Spam.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send OTP');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await extensionApi<AuthTokensResponse>('/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({
          email: email.trim(),
          otp: otpCode.trim(),
          purpose: authMode,
          ...(authMode === 'register' && otpFullName.trim() ? { fullName: otpFullName.trim() } : {}),
        }),
        skipAuth: true,
      });
      await saveTokens(res.accessToken, res.refreshToken);
      setStatusLog('');
      setOtpSent(false);
      setOtpCode('');
      setOtpDevHint(null);
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OTP verification failed');
    } finally {
      setBusy(false);
    }
  };

  const startNewApplication = async () => {
    setInspected(null);
    setSavedJob(null);
    setMatchResult(null);
    setTailoredResult(null);
    setAnswers({});
    setFillResult(null);
    setAiAnswerResult(null);
    setAiQuestion('');
    setSubmissionMessage('');
    setError(null);
    await inspectActiveTab();
  };

  const openAiQuestionHelper = async () => {
    setError(null);
    setScreen('AI_QA');
    if (!inspected) {
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (
          tab?.id &&
          tab.url &&
          !/^(chrome|edge|about|devtools|view-source|chrome-extension):/i.test(tab.url) &&
          !/^https:\/\/chromewebstore\.google\.com/i.test(tab.url)
        ) {
          const res = await sendTabMessage<InspectResponse>(tab.id, { type: 'INSPECT_PAGE' });
          if (res) setInspected(res);
        }
      } catch {
        // Non-blocking: user can still ask AI using profile/resume alone
      }
    }
  };

  const askTabAiAnswer = async (overrideQuestion?: string) => {
    const promptText = (overrideQuestion ?? aiQuestion).trim();
    if (!selectedProfileId) {
      setError('Select a candidate profile first');
      return;
    }
    if (!promptText) {
      setError('Enter or paste a question from the tab');
      return;
    }
    setBusy(true);
    setError(null);
    setCopiedAnswer(false);
    setAiQuestion('');
    const userMsgId = `u_${Date.now()}`;
    setChatMessages((prev) => [
      ...prev,
      { id: userMsgId, role: 'user', content: promptText },
    ]);
    try {
      const res = await extensionApi<GeneratedAnswerResult & { provider?: string; model?: string }>(
        '/ai/generate-answer',
        {
          method: 'POST',
          body: JSON.stringify({
            profileId: selectedProfileId,
            jobId: savedJob?.id,
            question: promptText,
            jobDescription:
              inspected?.jobDetails?.description ||
              (inspected?.jobDetails
                ? `${inspected.jobDetails.title} at ${inspected.jobDetails.companyName}`
                : undefined),
          }),
        },
      );
      setAiAnswerResult(res);
      setChatMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          content:
            res.suggestedAnswer ??
            'Not enough verified profile data to answer safely.',
          provider: res.provider,
          model: res.model,
          missingData: res.missingInformation,
        },
      ]);
      if (res.provider) setAiProviderUsed(`${res.provider} (${res.model || ''})`);
      setTimeout(() => chatEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI answer generation failed');
    } finally {
      setBusy(false);
    }
  };

  const inspectActiveTab = async () => {
    setError(null);
    setBusy(true);
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) throw new Error('No active tab found');

      if (
        tab.url &&
        (/^(chrome|edge|about|devtools|view-source|chrome-extension):/i.test(tab.url) ||
          /^https:\/\/chromewebstore\.google\.com/i.test(tab.url))
      ) {
        setInspected({ supported: false, platform: 'UNKNOWN', url: tab.url });
        setScreen('UNSUPPORTED');
        return;
      }

      const res = await sendTabMessage<InspectResponse>(tab.id, { type: 'INSPECT_PAGE' });

      setInspected(res);
      if (!res?.supported || !res.jobDetails) {
        setScreen('UNSUPPORTED');
        return;
      }

      // Normalize & store job in backend
      const safeJobPayload = {
        ...res.jobDetails,
        title: (res.jobDetails.title || 'Application Form').slice(0, 240),
        companyName: (res.jobDetails.companyName || 'Company').slice(0, 190),
        description:
          res.jobDetails.description && res.jobDetails.description.trim().length >= 2
            ? res.jobDetails.description
            : `Job imported from ${res.jobDetails.applicationUrl}`,
        location: res.jobDetails.location ? res.jobDetails.location.slice(0, 190) : undefined,
        atsPlatform: res.platform,
        expiresAt: res.jobDetails.expiresAt ?? undefined,
        capturedViaExtension: true,
      };
      const job = await extensionApi<JobDto>('/jobs', {
        method: 'POST',
        body: JSON.stringify(safeJobPayload),
      });
      setSavedJob(job);
      setTailoredResult(null);
      setTailorLimitHit(false);
      setScreen('JOB_DETECTED');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to inspect current page';
      if (/cannot access contents of the page|manifest must request permission|cannot be scripted/i.test(msg)) {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
        setInspected({ supported: false, platform: 'UNKNOWN', url: tab?.url || '' });
        setScreen('UNSUPPORTED');
        setError('This browser tab cannot be scripted directly. Switch to an open job posting or application form tab and retry.');
      } else {
        setError(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  const analyzeMatch = async () => {
    if (!savedJob || !selectedProfileId) return;
    setBusy(true);
    setError(null);
    try {
      const match = await extensionApi<JobMatchDto>(`/matching/analyze/${savedJob.id}`, {
        method: 'POST',
        body: JSON.stringify({ profileId: selectedProfileId }),
      });
      setMatchResult(match);
      setScreen('MATCH_DETAILS');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Match analysis failed');
    } finally {
      setBusy(false);
    }
  };

  const [statusLog, setStatusLog] = useState<string>('');
  const [windowId, setWindowId] = useState<number | null>(null);

  useEffect(() => {
    chrome.windows?.getCurrent((w) => {
      if (w?.id) setWindowId(w.id);
    });
  }, []);

  const waitForTabComplete = async (tabId: number): Promise<void> => {
    // Allow brief window for Chrome to transition tab status to 'loading' on anchor/script navigation
    await new Promise((r) => setTimeout(r, 250));
    const deadline = Date.now() + 7000;
    while (Date.now() < deadline) {
      const info = await chrome.tabs.get(tabId).catch(() => null);
      if (info?.status === 'complete') break;
      await new Promise((r) => setTimeout(r, 200));
    }
    await new Promise((r) => setTimeout(r, 250));
  };

  const injectTopFrameContentScript = async (tabId: number): Promise<void> => {
    const manifest = chrome.runtime.getManifest();
    const scriptFile = manifest.content_scripts?.[0]?.js?.[0] || 'content.js';
    await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      files: [scriptFile],
    });
  };

  const rawSendTopFrame = async <T,>(tabId: number, payload: unknown): Promise<T> => {
    const timer = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Page response timed out. Refresh the tab and try again.')), 45000),
    );
    return Promise.race([
      chrome.tabs.sendMessage(tabId, payload, { frameId: 0 }) as Promise<T>,
      timer,
    ]);
  };

  const sendTabMessage = async <T,>(tabId: number, payload: unknown): Promise<T> => {
    try {
      const res = await rawSendTopFrame<T & { navigated?: boolean }>(tabId, payload);
      if (res && typeof res === 'object' && res.navigated) {
        await waitForTabComplete(tabId);
        await injectTopFrameContentScript(tabId);
        return await rawSendTopFrame<T>(tabId, payload);
      }
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        /message channel closed|receiving end does not exist|could not establish connection|extension context invalidated/i.test(
          msg,
        )
      ) {
        await waitForTabComplete(tabId);
        await injectTopFrameContentScript(tabId);
        return await rawSendTopFrame<T>(tabId, payload);
      }
      throw err;
    }
  };

  const fetchResumePayload = async (selectedResume: ResumeDto | null): Promise<ResumeDto | null> => {
    if (!selectedResume) return null;
    try {
      const { accessToken } = await getTokens();
      const apiBase = process.env.VITE_API_URL || 'http://localhost:4000/api/v1';
      const fileRes = await fetch(`${apiBase}/resumes/${selectedResume.id}/file`, {
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
      });
      if (fileRes.ok) {
        const buf = await fileRes.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = '';
        for (let i = 0; i < bytes.byteLength; i++) {
          binary += String.fromCharCode(bytes[i]);
        }
        return { ...selectedResume, fileBase64: btoa(binary) };
      }
    } catch {
      // Fallback gracefully
    }
    return selectedResume;
  };

  const ensureFormOpenAndReady = async (tabId: number, platform?: string): Promise<void> => {
    const initial = await sendTabMessage<{ ready: boolean; stepSignature?: string; error?: string }>(tabId, {
      type: 'GET_FORM_STATUS',
      platform,
    });
    if (initial?.stepSignature === 'auth-required' && initial.error) {
      throw new Error(initial.error);
    }
    if (initial?.ready) return;

    setStatusLog('Opening application form (Apply / Easy Apply)...');
    const trigger = await sendTabMessage<{ triggered: boolean; error?: string }>(tabId, {
      type: 'TRIGGER_APPLY',
      platform,
    });
    if (!trigger?.triggered) {
      if (trigger?.error) throw new Error(trigger.error);
      return;
    }

    let clickedSecondaryChoice = false;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 300));
      const info = await chrome.tabs.get(tabId).catch(() => null);
      if (info?.status === 'loading') {
        await waitForTabComplete(tabId);
      }
      try {
        const status = await sendTabMessage<{ ready: boolean; stepSignature?: string; error?: string }>(tabId, {
          type: 'GET_FORM_STATUS',
          platform,
        });
        if (status?.stepSignature === 'auth-required' && status.error) {
          throw new Error(status.error);
        }
        if (status?.ready) {
          await new Promise((r) => setTimeout(r, 350));
          return;
        }
        if (status?.stepSignature === 'apply-choice-open' && !clickedSecondaryChoice) {
          clickedSecondaryChoice = true;
          setStatusLog('Selecting Apply Manually on Workday...');
          await sendTabMessage(tabId, { type: 'TRIGGER_APPLY', platform });
        }
      } catch (pollErr) {
        if (pollErr instanceof Error && /sign in/i.test(pollErr.message)) {
          throw pollErr;
        }
        // Tab still transitioning; keep polling until timeout
      }
    }
  };

  const readScreenAndMapAllFields = async (
    seedAnswers: Record<string, string> = answers,
    ensureOpen = false,
    overrideResumeId?: string,
  ): Promise<{
    schema: FormSchema;
    mappedAnswers: Record<string, string>;
  }> => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error('No active tab');

    if (ensureOpen) {
      await ensureFormOpenAndReady(tab.id, inspected?.platform);
    }

    setStatusLog('Inspecting form fields & dropdown options...');
    const deepInspect = await sendTabMessage<InspectResponse>(tab.id, {
      type: 'INSPECT_PAGE',
      inspectOptions: true,
      prepare: false,
    });

    const schema = deepInspect?.formSchema ?? inspected?.formSchema;
    if (!schema) throw new Error('Could not read form schema from page');
    if (deepInspect?.formSchema) setInspected(deepInspect);

    const targetFields = schema.fields.filter(
      (f) =>
        f.type !== 'file' &&
        f.label &&
        f.label.trim().length >= 2 &&
        (!f.semanticKey || (f.options && f.options.length > 0)),
    );

    const nextAnswers = { ...seedAnswers };
    if (targetFields.length > 0) {
      setStatusLog(`AI analyzing ${targetFields.length} fields & screen options...`);
      const res = await extensionApi<{
        mappedValues: Record<string, string>;
        missingFields: string[];
        provider: string;
        model: string;
      }>('/ai/fill-form', {
        method: 'POST',
        body: JSON.stringify({
          profileId: selectedProfileId,
          resumeId: overrideResumeId || selectedResumeId || undefined,
          jobId: savedJob?.id,
          fields: targetFields,
          screenText: schema.screenText,
          jobTitle: deepInspect?.jobDetails?.title || inspected?.jobDetails?.title,
          companyName: deepInspect?.jobDetails?.companyName || inspected?.jobDetails?.companyName,
          jobDescription: deepInspect?.jobDetails?.description || inspected?.jobDetails?.description,
        }),
      });
      Object.assign(nextAnswers, res.mappedValues ?? {});
      setAnswers(nextAnswers);
      setAiProviderUsed(`${res.provider} (${res.model})`);
    }

    return { schema, mappedAnswers: nextAnswers };
  };

  const runEndToEndAutoFill = async (resumeOverride?: ResumeDto | null) => {
    const profile = profiles.find((p) => p.id === selectedProfileId);
    const selectedResume =
      (resumeOverride && typeof resumeOverride === 'object' && 'id' in resumeOverride
        ? resumeOverride
        : resumes.find((r) => r.id === selectedResumeId)) ?? null;
    if (!profile) {
      setError('Select a candidate profile first');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const resumePayload = await fetchResumePayload(selectedResume);
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) throw new Error('No active tab');

      let combinedFill: FillResult | null = null;
      let rollingAnswers = { ...answers };
      const maxSteps = 8;

      for (let step = 1; step <= maxSteps; step++) {
        const { schema, mappedAnswers } = await readScreenAndMapAllFields(
          rollingAnswers,
          step === 1,
          selectedResume?.id,
        );
        rollingAnswers = mappedAnswers;

        if (schema.fields.length === 0 && step === 1) {
          throw new Error('No active form or Easy Apply modal found on this page. Click Apply/Easy Apply first.');
        }

        const beforeStatus = await sendTabMessage<{ stepSignature: string; atFinalReview?: boolean }>(tab.id, {
          type: 'GET_FORM_STATUS',
          platform: inspected?.platform,
        });

        if (schema.fields.length > 0) {
          setStatusLog(`Step ${step}: filling fields, radios, dropdowns & resume...`);
          const res = await sendTabMessage<{ fillResult?: FillResult; error?: string }>(tab.id, {
            type: 'AUTOFILL_PAGE',
            profile,
            resume: resumePayload,
            answers: rollingAnswers,
          });
          if (res.error) throw new Error(res.error);
          if (res.fillResult) {
            if (!combinedFill) {
              combinedFill = {
                ...res.fillResult,
                details: [...res.fillResult.details],
                missingFields: [...res.fillResult.missingFields],
                warnings: [...res.fillResult.warnings],
              };
            } else {
              combinedFill.filledCount += res.fillResult.filledCount;
              combinedFill.totalFields += res.fillResult.totalFields;
              combinedFill.details.push(...res.fillResult.details);
              combinedFill.missingFields.push(...res.fillResult.missingFields);
              combinedFill.warnings.push(...res.fillResult.warnings);
            }
          }
        }

        const nextTrigger = await sendTabMessage<{
          triggered: boolean;
          atFinalReview?: boolean;
          error?: string;
        }>(tab.id, {
          type: 'TRIGGER_NEXT_STEP',
          platform: inspected?.platform,
        });

        if (!nextTrigger?.triggered) {
          if (nextTrigger?.atFinalReview && combinedFill) {
            combinedFill.warnings.push('Reached Final Review — verify & click Submit manually.');
          }
          break;
        }

        setStatusLog(`Step ${step}: saving & advancing to next screen...`);
        let advanced = false;
        let atFinalReview = false;
        let stepError: string | undefined;
        const stepDeadline = Date.now() + 6500;
        while (Date.now() < stepDeadline) {
          await new Promise((r) => setTimeout(r, 250));
          const info = await chrome.tabs.get(tab.id).catch(() => null);
          if (info?.status === 'loading') {
            await waitForTabComplete(tab.id);
          }
          const afterStatus = await sendTabMessage<{
            ready: boolean;
            stepSignature: string;
            atFinalReview?: boolean;
            error?: string;
          }>(tab.id, {
            type: 'GET_FORM_STATUS',
            platform: inspected?.platform,
          }).catch(() => null);
          if (!afterStatus) continue;
          if (afterStatus.atFinalReview) {
            advanced = true;
            atFinalReview = true;
            break;
          }
          if (afterStatus.ready && afterStatus.stepSignature !== beforeStatus?.stepSignature) {
            await new Promise((r) => setTimeout(r, 450));
            advanced = true;
            break;
          }
          if (afterStatus.error) {
            stepError = afterStatus.error;
            break;
          }
        }

        if (atFinalReview) {
          if (combinedFill) {
            combinedFill.warnings.push('Reached Final Review — verify & click Submit manually.');
          }
          break;
        }
        if (!advanced) {
          if (stepError && combinedFill) {
            combinedFill.warnings.push(`Paused at step ${step}: ${stepError}`);
          }
          break;
        }
      }

      if (combinedFill && combinedFill.filledCount > 0) {
        void extensionApi('/jobs/record-extension-fill', {
          method: 'POST',
          body: JSON.stringify({
            jobId: savedJob?.id,
            url: tab.url || inspected?.jobDetails?.applicationUrl || '',
            title: inspected?.jobDetails?.title,
            companyName: inspected?.jobDetails?.companyName,
            description: inspected?.jobDetails?.description,
            location: inspected?.jobDetails?.location ?? null,
            employmentType: inspected?.jobDetails?.employmentType ?? null,
            workMode: inspected?.jobDetails?.workMode ?? null,
            atsPlatform: inspected?.platform ?? null,
            expiresAt: inspected?.jobDetails?.expiresAt ?? null,
            filledCount: combinedFill.filledCount,
          }),
        }).catch(() => undefined);
      }

      setFillResult(combinedFill);
      setStatusLog('');
      setScreen('REVIEW');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'End-to-end autofill failed');
      setStatusLog('');
    } finally {
      setBusy(false);
    }
  };

  const downloadResumeById = async (resumeId: string, fileName: string) => {
    try {
      const { accessToken } = await getTokens();
      const apiBase = process.env.VITE_API_URL || 'http://localhost:4000/api/v1';
      const res = await fetch(`${apiBase}/resumes/${resumeId}/file?download=1`, {
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
      });
      if (!res.ok) throw new Error('Could not download resume PDF');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Resume download failed');
    }
  };

  const tailorResumeAndApply = async (autoApplyAfter = true) => {
    if (!savedJob?.id) {
      setError('Detect a job on this tab first.');
      return;
    }
    const picked = resumes.find((r) => r.id === selectedResumeId) ?? null;
    const parentOriginal = picked?.parentResumeId
      ? resumes.find((r) => r.id === picked.parentResumeId) ?? null
      : null;
    const sourceResume =
      parentOriginal ?? picked ?? resumes.find((r) => r.isDefault) ?? resumes[0] ?? null;

    if (!sourceResume) {
      setError('Upload a base resume in ApplyJobs Web (Resumes tab) first before tailoring for this job.');
      return;
    }

    setBusy(true);
    setTailoring(true);
    setError(null);
    let readyToApply: ResumeDto | null = null;
    try {
      let activeSource = sourceResume;
      if (activeSource.parseStatus !== 'COMPLETED') {
        setStatusLog('Parsing base resume before tailoring…');
        activeSource = await extensionApi<ResumeDto>(`/resumes/${activeSource.id}/parse`, {
          method: 'POST',
        });
        setResumes((prev) => prev.map((r) => (r.id === activeSource.id ? activeSource : r)));
      }

      setStatusLog(`Generating customized resume PDF for ${savedJob.companyName}…`);
      const res = await extensionApi<{
        resume: ResumeDto;
        changes: Array<{ section: string; label: string; before: string; after: string }>;
        rejected: string[];
        provider: string;
        model: string;
        quota?: TailorQuotaDto;
      }>(`/resumes/${activeSource.id}/tailor`, {
        method: 'POST',
        body: JSON.stringify({ jobId: savedJob.id }),
      });

      setResumes((prev) => [res.resume, ...prev.filter((r) => r.id !== res.resume.id)]);
      setSelectedResumeId(res.resume.id);
      setTailoredResult(res);
      setTailorLimitHit(false);
      if (res.quota) setTailorQuota(res.quota);
      setAiProviderUsed(`${res.provider} (${res.model})`);
      readyToApply = res.resume;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to generate customized resume';
      if (/daily limit|5 customized resumes/i.test(msg)) {
        setTailorLimitHit(true);
        extensionApi<TailorQuotaDto>('/resumes/tailor-quota')
          .then((q) => setTailorQuota(q))
          .catch(() => undefined);
      }
      setError(msg);
      setStatusLog('');
      setTailoring(false);
      setBusy(false);
      return;
    }

    setTailoring(false);
    if (!autoApplyAfter || !readyToApply) {
      setStatusLog(`Tailored PDF "${readyToApply?.fileName ?? 'resume'}" generated & selected!`);
      setBusy(false);
      return;
    }

    await runEndToEndAutoFill(readyToApply);
  };

  const generateSuggestedAnswers = async () => {
    if (!inspected?.formSchema || !selectedProfileId) return;
    setBusy(true);
    setError(null);
    try {
      await readScreenAndMapAllFields(answers, true);
      setStatusLog('');
      setScreen('AUTOFILL_ASSISTANT');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI full-form mapping failed');
      setStatusLog('');
    } finally {
      setBusy(false);
    }
  };

  const runAutofill = async () => {
    const profile = profiles.find((p) => p.id === selectedProfileId);
    const selectedResume = resumes.find((r) => r.id === selectedResumeId) ?? null;
    if (!profile) {
      setError('Select a candidate profile first');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const resumePayload = await fetchResumePayload(selectedResume);
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) throw new Error('No active tab');
      const res = await sendTabMessage<{ fillResult?: FillResult; error?: string }>(tab.id, {
        type: 'AUTOFILL_PAGE',
        profile,
        resume: resumePayload,
        answers,
      });
      if (res.error) throw new Error(res.error);
      if (res.fillResult && res.fillResult.filledCount > 0 && tab.url) {
        void extensionApi('/jobs/record-extension-fill', {
          method: 'POST',
          body: JSON.stringify({
            jobId: savedJob?.id,
            url: tab.url,
            title: inspected?.jobDetails?.title,
            companyName: inspected?.jobDetails?.companyName,
            description: inspected?.jobDetails?.description,
            location: inspected?.jobDetails?.location ?? null,
            employmentType: inspected?.jobDetails?.employmentType ?? null,
            workMode: inspected?.jobDetails?.workMode ?? null,
            atsPlatform: inspected?.platform ?? null,
            expiresAt: inspected?.jobDetails?.expiresAt ?? null,
            filledCount: res.fillResult.filledCount,
          }),
        }).catch(() => undefined);
      }
      setFillResult(res.fillResult ?? null);
      setScreen('REVIEW');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Autofill failed');
    } finally {
      setBusy(false);
    }
  };

  const confirmAndRecordSubmission = async (markSubmitted: boolean) => {
    if (!savedJob || !selectedProfileId) return;
    setBusy(true);
    setError(null);
    try {
      if (markSubmitted) {
        const mode: AutomationMode = settings?.automationMode ?? 'APPROVAL';
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab?.id && mode === 'RESTRICTED_AUTOMATION' && inspected?.supportsAutoSubmit) {
          await sendTabMessage(tab.id, {
            type: 'SUBMIT_PAGE',
            mode,
            explicitUserApproval: true,
          });
        }
        await extensionApi('/ats/submit', {
          method: 'POST',
          body: JSON.stringify({
            jobId: savedJob.id,
            profileId: selectedProfileId,
            resumeId: selectedResumeId || null,
            platform: inspected?.platform ?? 'UNKNOWN',
            explicitUserApproval: true,
          }),
        });
        setSubmissionMessage('Application approved & recorded with timestamp in ApplyJobs.');
      } else {
        await extensionApi('/applications', {
          method: 'POST',
          body: JSON.stringify({
            jobId: savedJob.id,
            profileId: selectedProfileId,
            resumeId: selectedResumeId || null,
            status: 'AWAITING_APPROVAL',
          }),
        });
        setSubmissionMessage('Application staged as Awaiting Approval (not marked Applied).');
      }
      setScreen('COMPLETED');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record application');
    } finally {
      setBusy(false);
    }
  };


  const WEB_URL = (process.env.VITE_WEB_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const stepIndex: Record<Screen, number> = {
    LOGIN: -1,
    DASHBOARD: 0,
    UNSUPPORTED: 0,
    AI_QA: 0,
    OUTREACH: 0,
    JOB_DETECTED: 1,
    MATCH_DETAILS: 2,
    AUTOFILL_ASSISTANT: 3,
    REVIEW: 4,
    COMPLETED: 5,
  };
  const steps = ['Detect', 'Match', 'Fill', 'Review'];
  const currentStep = stepIndex[screen];
  const showStepper = ['JOB_DETECTED', 'MATCH_DETAILS', 'AUTOFILL_ASSISTANT', 'REVIEW'].includes(screen);
  const initial = (user?.email ?? '?').charAt(0).toUpperCase();
  const fillPct =
    fillResult && fillResult.totalFields > 0
      ? Math.round((fillResult.filledCount / fillResult.totalFields) * 100)
      : 0;
  const activeTabId = async (): Promise<number> => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error('No active tab found');
    if (
      tab.url &&
      (/^(chrome|edge|about|devtools|view-source|chrome-extension):/i.test(tab.url) ||
        /^https:\/\/chromewebstore\.google\.com/i.test(tab.url))
    ) {
      throw new Error('This tab cannot be read. Open LinkedIn in the active tab and retry.');
    }
    return tab.id;
  };
  const readChat = async (readMessages: boolean): Promise<ChatInfo> => {
    const tabId = await linkedInTabId();
    return (await linkedInCall<ChatInfo>(tabId, 'readChat', [readMessages])) ?? { source: 'none', messages: [] };
  };
  const getSelection = async (): Promise<string> => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || /^(chrome|edge|about|devtools|view-source|chrome-extension):/i.test(tab.url || '')) return '';
    const res = await sendTabMessage<{ text?: string }>(tab.id, { type: 'GET_SELECTION' });
    return res?.text ?? '';
  };
  const composeOnTab = async (text: string): Promise<ComposeOutcome> => {
    const tabId = await linkedInTabId();
    return linkedInCall<ComposeOutcome>(tabId, 'compose', [text]);
  };
  const sendOnTab = async () => {
    const tabId = await linkedInTabId();
    return linkedInCall<{ ok: boolean; reason?: string }>(tabId, 'send');
  };
  const outreachRoles = (() => {
    const p = profiles.find((x) => x.id === selectedProfileId) ?? profiles[0];
    const saved = (p?.preferences?.targetRoles ?? []) as string[];
    return Array.from(new Set([...saved, p?.currentDesignation ?? ''].map((r) => r.trim()).filter(Boolean)));
  })();
  const goBackToJob = () => setScreen(inspected?.jobDetails ? 'JOB_DETECTED' : 'DASHBOARD');
  const modeLabel: Record<string, string> = {
    AUTOFILL: 'Autofill only',
    APPROVAL: 'Approval required',
    RESTRICTED_AUTOMATION: 'Restricted automation',
  };
  const modeKey = settings?.automationMode ?? 'APPROVAL';

  return (
    <div className="container">
      <header className="header">
        <div className="brand">
          <span className="logo">AJ</span>
          <span>ApplyJobs</span>
        </div>
        <div className="header-actions">
          {user && (
            <>
              <button
                className="icon-btn accent"
                type="button"
                title="Ask AI to answer any question on this tab"
                aria-label="Ask AI"
                onClick={openAiQuestionHelper}
                disabled={busy}
              >
                <Icon name="sparkles" />
              </button>
              <button
                className="icon-btn"
                type="button"
                title="Start a new application on the active tab"
                aria-label="New application"
                onClick={startNewApplication}
                disabled={busy}
              >
                <Icon name="plus" />
              </button>
            </>
          )}
          <button
            className="icon-btn"
            type="button"
            title="Open in Chrome Side Panel (stays open while you work)"
            aria-label="Open side panel"
            onClick={() => {
              if (windowId && chrome.sidePanel?.open) {
                chrome.sidePanel
                  .open({ windowId })
                  .then(() => window.close())
                  .catch((err) => setError(err instanceof Error ? err.message : 'Side panel unavailable'));
              } else {
                setError('Right-click the ApplyJobs icon and choose "Open side panel".');
              }
            }}
          >
            <Icon name="panel" />
          </button>
          {user && (
            <button
              className="icon-btn"
              type="button"
              title="Log out"
              aria-label="Log out"
              onClick={async () => {
                await clearTokens();
                setUser(null);
                setScreen('LOGIN');
              }}
            >
              <Icon name="logout" />
            </button>
          )}
        </div>
      </header>

      {showStepper && (
        <nav className="stepper" aria-label="Progress">
          {steps.map((label, i) => {
            const n = i + 1;
            const state = n < currentStep ? 'done' : n === currentStep ? 'active' : '';
            return (
              <React.Fragment key={label}>
                <div className={`step ${state}`} aria-current={state === 'active' ? 'step' : undefined}>
                  <span className="dot">{state === 'done' ? <Icon name="check" size={11} /> : n}</span>
                  <span className="label">{label}</span>
                </div>
                {i < steps.length - 1 && <span className={`step-line ${n < currentStep ? 'done' : ''}`} />}
              </React.Fragment>
            );
          })}
        </nav>
      )}

      <main className={`content${screen === 'AI_QA' ? ' chat-mode' : ''}`}>
        {error && (
          <div className="banner error" role="alert">
            <Icon name="alert" size={16} />
            <span className="grow">{error}</span>
            <button type="button" onClick={() => setError(null)} aria-label="Dismiss error">
              ✕
            </button>
          </div>
        )}
        {statusLog && (
          <div className="banner info" role="status">
            {busy ? <span className="spinner" /> : <Icon name="info" size={16} />}
            <span className="grow">{statusLog}</span>
            {busy && (
              <button
                type="button"
                onClick={() => {
                  setBusy(false);
                  setStatusLog('');
                }}
              >
                Cancel
              </button>
            )}
          </div>
        )}

        {screen === 'LOGIN' && (
          <form
            className="card"
            onSubmit={
              loginMethod === 'password'
                ? handleLogin
                : otpSent
                  ? handleVerifyOtp
                  : handleRequestOtp
            }
          >
            <div className="hero">
              <span className="logo">AP</span>
              <h1>{authMode === 'login' ? 'Welcome back' : 'Create account'}</h1>
              <p className="muted">
                {authMode === 'login'
                  ? 'Sign in with password or Email OTP (works for Google accounts too).'
                  : 'Verify your email with OTP or set a password.'}
              </p>
            </div>

            <div className="auth-tabs" role="tablist" aria-label="Sign in method">
              <button
                type="button"
                role="tab"
                aria-selected={loginMethod === 'password'}
                className={`auth-tab${loginMethod === 'password' ? ' active' : ''}`}
                onClick={() => {
                  setLoginMethod('password');
                  setOtpSent(false);
                  setOtpCode('');
                  setOtpDevHint(null);
                  setError(null);
                  setStatusLog('');
                }}
              >
                Password
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={loginMethod === 'otp'}
                className={`auth-tab${loginMethod === 'otp' ? ' active' : ''}`}
                onClick={() => {
                  setLoginMethod('otp');
                  setError(null);
                  setStatusLog('');
                }}
              >
                Email OTP
              </button>
            </div>

            {authMode === 'register' && (
              <div className="field-group">
                <label htmlFor="ap-name">Full Name</label>
                <input
                  id="ap-name"
                  className="input"
                  type="text"
                  placeholder="Your full name"
                  value={otpFullName}
                  onChange={(e) => setOtpFullName(e.target.value)}
                />
              </div>
            )}

            <div className="field-group">
              <div className="row between">
                <label htmlFor="ap-email">Email</label>
                {loginMethod === 'otp' && otpSent && (
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => {
                      setOtpSent(false);
                      setOtpCode('');
                      setOtpDevHint(null);
                      setError(null);
                      setStatusLog('');
                    }}
                  >
                    Change email
                  </button>
                )}
              </div>
              <input
                id="ap-email"
                className="input"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={loginMethod === 'otp' && otpSent}
                required
              />
            </div>

            {loginMethod === 'password' ? (
              <>
                <div className="field-group">
                  <label htmlFor="ap-pass">Password</label>
                  <input
                    id="ap-pass"
                    className="input"
                    type="password"
                    autoComplete={authMode === 'register' ? 'new-password' : 'current-password'}
                    placeholder="••••••••"
                    minLength={authMode === 'register' ? 8 : 1}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                </div>
                <button className="btn block" type="submit" disabled={busy}>
                  {busy && <span className="spinner" />}
                  {busy
                    ? authMode === 'register'
                      ? 'Creating account…'
                      : 'Signing in…'
                    : authMode === 'register'
                      ? 'Create account'
                      : 'Sign in'}
                </button>
              </>
            ) : (
              <>
                {otpSent && (
                  <>
                    {otpDevHint && (
                      <div className="banner info">
                        <Icon name="info" size={14} />
                        <span className="grow">
                          Dev preview OTP: <strong>{otpDevHint}</strong>
                        </span>
                      </div>
                    )}
                    <div className="field-group">
                      <label htmlFor="ap-otp">6-Digit OTP</label>
                      <input
                        id="ap-otp"
                        className="input otp-input"
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        autoComplete="one-time-code"
                        placeholder="000000"
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        required
                      />
                    </div>
                  </>
                )}

                <button
                  className="btn block"
                  type="submit"
                  disabled={busy || (otpSent && otpCode.trim().length !== 6)}
                >
                  {busy && <span className="spinner" />}
                  {otpSent
                    ? busy
                      ? 'Verifying…'
                      : authMode === 'register'
                        ? 'Verify & create account'
                        : 'Verify & sign in'
                    : busy
                      ? 'Sending OTP…'
                      : 'Send 6-digit OTP'}
                </button>

                {otpSent && (
                  <button
                    className="btn secondary block"
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRequestOtp()}
                  >
                    Resend OTP
                  </button>
                )}
              </>
            )}

            <button
              className="btn ghost block"
              type="button"
              onClick={() => {
                setAuthMode(authMode === 'login' ? 'register' : 'login');
                setOtpSent(false);
                setOtpCode('');
                setOtpDevHint(null);
                setError(null);
                setStatusLog('');
              }}
            >
              {authMode === 'login' ? 'New here? Create an account' : 'Already have an account? Sign in'}
            </button>
          </form>
        )}

        {screen === 'DASHBOARD' && (
          <>
            <div className="card">
              <div className="user-chip">
                <span className="avatar">{initial}</span>
                <div className="meta">
                  <strong>Assistant ready</strong>
                  <span>{user?.email}</span>
                </div>
                <span className="badge green">● Online</span>
              </div>
              <div className="mode-hint">
                <Icon name="shield" size={15} />
                <span>
                  <strong>{modeLabel[modeKey] ?? modeKey}</strong> — you always review before submit.
                </span>
              </div>
              <div className="field-group">
                <label htmlFor="ap-profile">Candidate profile</label>
                <select
                  id="ap-profile"
                  className="select"
                  value={selectedProfileId}
                  onChange={(e) => setSelectedProfileId(e.target.value)}
                >
                  {profiles.length === 0 && <option value="">No profile — create one on the web app</option>}
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.fullName}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field-group">
                <label htmlFor="ap-resume">Resume</label>
                <select
                  id="ap-resume"
                  className="select"
                  value={selectedResumeId}
                  onChange={(e) => setSelectedResumeId(e.target.value)}
                >
                  <option value="">None selected</option>
                  {resumes.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.fileName} {r.isDefault ? '(Default)' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="row between">
                <span className="muted">
                  AI: <strong>{settings?.aiProvider ?? 'auto'}</strong>
                  {settings?.preferences?.aiKeySummary?.hasAnyCustomKey ? ' · personal key ✓' : ''}
                </span>
                <button
                  className="btn secondary sm"
                  type="button"
                  onClick={() => chrome.tabs.create({ url: `${WEB_URL}/settings` })}
                >
                  <Icon name="key" size={12} /> API keys
                </button>
              </div>
            </div>
            <button className="btn block" onClick={inspectActiveTab} disabled={busy || !selectedProfileId}>
              {busy ? <span className="spinner" /> : <Icon name="scan" />}
              {busy ? 'Scanning page…' : 'Detect job on this tab'}
            </button>
            <button className="btn secondary block" type="button" onClick={openAiQuestionHelper} disabled={busy}>
              <Icon name="sparkles" /> Ask AI to answer a question
            </button>
            <button className="btn secondary block" type="button" onClick={() => setScreen('OUTREACH')} disabled={busy}>
              <Icon name="arrow-up" /> Message a recruiter (LinkedIn / Email)
            </button>
          </>
        )}

        {screen === 'JOB_DETECTED' && inspected?.jobDetails && (
          <div className="card">
            <div className="job-head">
              <span className="company-mark">{(inspected.jobDetails.companyName || '?').charAt(0).toUpperCase()}</span>
              <div style={{ minWidth: 0 }}>
                <h2 className="card-title">{inspected.jobDetails.title}</h2>
                <p className="muted">
                  {inspected.jobDetails.companyName}
                  {inspected.jobDetails.location ? ` · ${inspected.jobDetails.location}` : ''}
                </p>
              </div>
            </div>
            <div className="badge-wrap">
              <span className="badge green">
                <Icon name="check" size={11} /> {inspected.displayName || inspected.platform}
              </span>
              {inspected.jobDetails.workMode && <span className="badge">{inspected.jobDetails.workMode}</span>}
              {inspected.jobDetails.employmentType && (
                <span className="badge">{inspected.jobDetails.employmentType}</span>
              )}
            </div>
            <div className="stats">
              <div className="stat">
                <b>{inspected.formSchema?.fields.length ?? 0}</b>
                <span>Fields detected</span>
              </div>
              <div className="stat">
                <b>{inspected.formSchema?.customQuestions.length ?? 0}</b>
                <span>Custom questions</span>
              </div>
            </div>
            {inspected.formSchema?.hasCaptcha && (
              <div className="banner" style={{ background: 'var(--warn-soft)', color: 'var(--warn)', borderColor: 'transparent' }}>
                <Icon name="alert" size={16} />
                <span className="grow">CAPTCHA detected — you'll need to verify manually.</span>
              </div>
            )}
            {resumes.length > 0 ? (
              <div className="field-group">
                <div className="row between">
                  <label htmlFor="ap-job-resume">Resume for this job</label>
                  {tailoredResult?.resume.id === selectedResumeId && (
                    <span className="badge green">Tailored v{tailoredResult.resume.version ?? 1}</span>
                  )}
                </div>
                <select
                  id="ap-job-resume"
                  className="select"
                  value={selectedResumeId}
                  onChange={(e) => setSelectedResumeId(e.target.value)}
                >
                  {resumes.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.fileName}
                      {r.kind === 'TAILORED' ? ` (Tailored v${r.version ?? 1})` : r.isDefault ? ' (Default)' : ''}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="banner info">
                <Icon name="info" size={14} />
                <span className="grow">No base resume uploaded yet. Upload one in Web to customize & attach.</span>
                <button type="button" onClick={() => chrome.tabs.create({ url: `${WEB_URL}/resumes` })}>
                  Upload
                </button>
              </div>
            )}
            {tailoredResult && (
              <div
                style={{
                  border: '1px solid var(--border)',
                  borderRadius: 8,
                  padding: '8px 10px',
                  background: 'var(--surface-2)',
                  fontSize: 12,
                }}
              >
                <div className="row between" style={{ marginBottom: 4 }}>
                  <span style={{ fontWeight: 600, color: 'var(--success)' }}>
                    Customized PDF ready ({tailoredResult.changes.length} updates)
                  </span>
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() =>
                      void downloadResumeById(tailoredResult.resume.id, tailoredResult.resume.fileName)
                    }
                  >
                    Download PDF
                  </button>
                </div>
                <p className="muted" style={{ fontSize: 11, margin: 0 }}>
                  {tailoredResult.changes.length > 0
                    ? `Updated: ${tailoredResult.changes.map((c) => c.label).join(', ')}`
                    : 'Kept verified wording ordered for this role.'}
                </p>
              </div>
            )}
            <button className="btn block" onClick={() => void runEndToEndAutoFill()} disabled={busy}>
              {busy && !tailoring ? <span className="spinner" /> : <Icon name="bolt" />}
              {busy && !tailoring
                ? 'Reading & filling…'
                : tailoredResult?.resume.id === selectedResumeId
                  ? 'Auto-fill with tailored resume'
                  : 'Auto-fill end to end'}
            </button>
            <button
              className="btn secondary block"
              type="button"
              onClick={() => void tailorResumeAndApply(true)}
              disabled={busy || !resumes.length}
            >
              {tailoring ? <span className="spinner" /> : <Icon name="sparkles" size={15} />}
              {tailoring
                ? 'Generating tailored resume…'
                : tailorQuota && !tailorQuota.isUnlimited
                  ? `Generate tailored resume & apply (${tailorQuota.remaining ?? 0}/5 left)`
                  : 'Generate tailored resume & apply'}
            </button>
            {(tailorLimitHit || tailorQuota?.upgradeRequired) && (
              <div
                className="banner"
                style={{
                  background: 'var(--warn-soft)',
                  color: 'var(--warn)',
                  borderColor: 'transparent',
                  flexDirection: 'column',
                  alignItems: 'stretch',
                  gap: 6,
                }}
              >
                <span>
                  Daily 5/5 tailored limit reached ({tailorQuota?.planCode ?? 'FREE'}). Continue with normal resume or upgrade to Pro.
                </span>
                <div className="action-row">
                  <button
                    type="button"
                    className="btn secondary sm"
                    onClick={() => void runEndToEndAutoFill()}
                    disabled={busy}
                  >
                    Use Normal Resume
                  </button>
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => chrome.tabs.create({ url: `${WEB_URL}/pricing` })}
                  >
                    Upgrade to Pro
                  </button>
                </div>
              </div>
            )}
            <div className="action-row">
              <button className="btn secondary" onClick={analyzeMatch} disabled={busy}>
                <Icon name="target" size={14} /> Match score
              </button>
              <button className="btn secondary" onClick={generateSuggestedAnswers} disabled={busy}>
                <Icon name="list" size={14} /> Review fields
              </button>
            </div>
            <div className="action-row">
              <button className="btn ghost" type="button" onClick={openAiQuestionHelper} disabled={busy}>
                <Icon name="sparkles" size={14} /> Ask AI
              </button>
              <button className="btn ghost" type="button" onClick={startNewApplication} disabled={busy}>
                <Icon name="plus" size={14} /> New
              </button>
            </div>
            <button className="btn secondary block" type="button" onClick={() => setScreen('OUTREACH')} disabled={busy}>
              <Icon name="arrow-up" size={14} /> Message the recruiter for this job
            </button>
          </div>
        )}

        {screen === 'MATCH_DETAILS' && matchResult && (
          <div className="card">
            <div className="score-wrap">
              <ScoreRing score={matchResult.matchScore} />
              <div>
                <h2 className="card-title">
                  {matchResult.matchScore >= 75
                    ? 'Strong match'
                    : matchResult.matchScore >= 50
                      ? 'Decent match'
                      : 'Weak match'}
                </h2>
                <p className="muted">{matchResult.explanation}</p>
              </div>
            </div>
            <hr className="divider" />
            <p className="section-label">Matched skills</p>
            <div className="chips">
              {matchResult.matchedSkills.length ? (
                matchResult.matchedSkills.map((s) => (
                  <span key={s} className="chip good">
                    {s}
                  </span>
                ))
              ) : (
                <span className="muted">None found</span>
              )}
            </div>
            <p className="section-label">Missing skills</p>
            <div className="chips">
              {matchResult.missingSkills.length ? (
                matchResult.missingSkills.map((s) => (
                  <span key={s} className="chip bad">
                    {s}
                  </span>
                ))
              ) : (
                <span className="muted">Nothing missing 🎉</span>
              )}
            </div>
            <button
              className="btn secondary block"
              type="button"
              onClick={() => void tailorResumeAndApply(true)}
              disabled={busy || !resumes.length}
            >
              {tailoring ? <span className="spinner" /> : <Icon name="sparkles" size={15} />}
              {tailoring
                ? 'Generating tailored resume…'
                : tailorQuota && !tailorQuota.isUnlimited
                  ? `Generate tailored resume & apply (${tailorQuota.remaining ?? 0}/5 left)`
                  : 'Generate tailored resume & apply'}
            </button>
            {(tailorLimitHit || tailorQuota?.upgradeRequired) && (
              <div
                className="banner"
                style={{
                  background: 'var(--warn-soft)',
                  color: 'var(--warn)',
                  borderColor: 'transparent',
                  flexDirection: 'column',
                  alignItems: 'stretch',
                  gap: 6,
                }}
              >
                <span>
                  Daily 5/5 tailored limit reached ({tailorQuota?.planCode ?? 'FREE'}). Continue with normal resume or upgrade to Pro.
                </span>
                <div className="action-row">
                  <button
                    type="button"
                    className="btn secondary sm"
                    onClick={() => void runEndToEndAutoFill()}
                    disabled={busy}
                  >
                    Use Normal Resume
                  </button>
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => chrome.tabs.create({ url: `${WEB_URL}/pricing` })}
                  >
                    Upgrade to Pro
                  </button>
                </div>
              </div>
            )}
            <button className="btn block" onClick={generateSuggestedAnswers} disabled={busy}>
              {busy && !tailoring && <span className="spinner" />} Continue to autofill
            </button>
            <button className="btn ghost block" type="button" onClick={goBackToJob}>
              Back
            </button>
          </div>
        )}

        {screen === 'AUTOFILL_ASSISTANT' && inspected?.formSchema && (
          <div className="card">
            <div className="row between">
              <h2 className="card-title">Review AI answers</h2>
              {aiProviderUsed && <span className="badge">{aiProviderUsed}</span>}
            </div>
            <p className="muted">
              Name, email, phone, links and resume fill automatically. Check the AI-mapped answers below and edit
              anything before filling.
            </p>
            <div className="field-list">
              {inspected.formSchema.fields
                .filter((f) => f.type !== 'file' && !f.semanticKey)
                .map((q) => (
                  <div className="field-group" key={q.id}>
                    <label>
                      {q.label} {q.required ? <span style={{ color: 'var(--danger)' }}>*</span> : ''}
                    </label>
                    <textarea
                      className="textarea"
                      rows={2}
                      value={answers[q.id] ?? ''}
                      onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })}
                      placeholder={
                        q.options?.length ? `Options: ${q.options.slice(0, 4).join(', ')}` : 'Enter verified answer…'
                      }
                    />
                  </div>
                ))}
            </div>
            <button className="btn block" onClick={runAutofill} disabled={busy}>
              {busy ? <span className="spinner" /> : <Icon name="bolt" />}
              {busy ? 'Filling form…' : 'Fill entire form'}
            </button>
            <button className="btn ghost block" type="button" onClick={goBackToJob}>
              Back
            </button>
          </div>
        )}

        {screen === 'REVIEW' && (
          <div className="card">
            <div>
              <h2 className="card-title">Review before you submit</h2>
              <p className="muted">
                {inspected?.jobDetails?.title} · {inspected?.jobDetails?.companyName}
              </p>
            </div>
            <div>
              <div className="row between" style={{ marginBottom: 6 }}>
                <span className="muted">
                  <strong>
                    {fillResult?.filledCount ?? 0}/{fillResult?.totalFields ?? 0}
                  </strong>{' '}
                  fields filled
                </span>
                <span className="muted">{fillPct}%</span>
              </div>
              <div className="progress" role="progressbar" aria-valuenow={fillPct} aria-valuemin={0} aria-valuemax={100}>
                <i style={{ width: `${fillPct}%` }} />
              </div>
            </div>
            <p className="muted">
              <Icon name="file" size={12} /> {resumes.find((r) => r.id === selectedResumeId)?.fileName ?? 'No resume attached'}
              {tailoredResult?.resume.id === selectedResumeId && (
                <span className="badge green" style={{ marginLeft: 6 }}>Tailored</span>
              )}
            </p>
            {Boolean(fillResult?.details?.length) && (
              <div className="review-list">
                {fillResult?.details.map((d, idx) => (
                  <div key={`${d.fieldId}-${idx}`} className="review-row">
                    <span className="lbl">
                      <span className={d.status === 'FILLED' ? 'ico-ok' : 'ico-warn'}>
                        <Icon name={d.status === 'FILLED' ? 'check-circle' : 'alert'} size={14} />
                      </span>
                      <span title={d.label}>{d.label}</span>
                    </span>
                    <span className="val" title={d.value ? String(d.value) : d.status}>
                      {d.value ? String(d.value) : d.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
            {fillResult?.warnings?.map((w, idx) => (
              <span key={idx} className="badge amber" style={{ whiteSpace: 'normal' }}>
                {w}
              </span>
            ))}
            {Boolean(fillResult?.missingFields.length) && (
              <span className="badge amber" style={{ whiteSpace: 'normal' }}>
                Needs manual input: {fillResult?.missingFields.join(', ')}
              </span>
            )}
            <button className="btn success block" onClick={() => confirmAndRecordSubmission(true)} disabled={busy}>
              {busy ? <span className="spinner" /> : <Icon name="check-circle" />} Approve & mark applied
            </button>
            <button
              className="btn secondary block"
              onClick={() => confirmAndRecordSubmission(false)}
              disabled={busy}
            >
              Save as awaiting approval
            </button>
            <div className="action-row">
              <button className="btn ghost" type="button" onClick={() => void runEndToEndAutoFill()} disabled={busy}>
                <Icon name="refresh" size={14} /> Refill
              </button>
              <button className="btn ghost" type="button" onClick={openAiQuestionHelper} disabled={busy}>
                <Icon name="sparkles" size={14} /> Ask AI
              </button>
              <button className="btn ghost" type="button" onClick={startNewApplication} disabled={busy}>
                <Icon name="plus" size={14} /> New
              </button>
            </div>
          </div>
        )}

        {screen === 'OUTREACH' && (
          <OutreachScreen
            profileId={selectedProfileId}
            roles={outreachRoles}
            webUrl={WEB_URL}
            readChat={readChat}
            getSelection={getSelection}
            composeOnTab={composeOnTab}
            sendOnTab={sendOnTab}
            onBack={goBackToJob}
            onError={setError}
          />
        )}

        {screen === 'AI_QA' && (
          <>
            <div className="chat-topbar">
              <div className="chat-topbar-left">
                <button
                  className="icon-btn"
                  type="button"
                  title="Back"
                  aria-label="Back"
                  onClick={goBackToJob}
                >
                  <Icon name="arrow-left" size={15} />
                </button>
                <span className="chat-title">Ask AI</span>
                {inspected?.jobDetails && (
                  <span className="chat-context-pill" title={`${inspected.jobDetails.title} · ${inspected.jobDetails.companyName}`}>
                    · {inspected.jobDetails.companyName}
                  </span>
                )}
              </div>
              <div className="row" style={{ gap: 6 }}>
                {chatMessages.length > 0 && (
                  <button
                    className="btn secondary sm"
                    type="button"
                    onClick={() => {
                      setChatMessages([]);
                      setAiAnswerResult(null);
                    }}
                  >
                    Clear
                  </button>
                )}
                <button
                  className="btn secondary sm"
                  type="button"
                  onClick={() => chrome.tabs.create({ url: `${WEB_URL}/settings` })}
                >
                  <Icon name="key" size={12} /> Keys
                </button>
              </div>
            </div>

            <div className="chat-thread">
              {chatMessages.length === 0 ? (
                <div className="chat-empty">
                  <div className="chat-empty-head">
                    <span className="chat-empty-icon">
                      <Icon name="sparkles" size={16} />
                    </span>
                    <h2>What can I help answer?</h2>
                    <p>
                      {inspected?.jobDetails
                        ? `Tailored to ${inspected.jobDetails.title} at ${inspected.jobDetails.companyName} using your profile.`
                        : 'Answers are grounded strictly in your verified ApplyJobs profile and resume.'}
                    </p>
                  </div>
                  <div className="prompt-list">
                    {(
                      inspected?.formSchema?.customQuestions?.slice(0, 3).map((q) => q.label) || [
                        'Why do you want to join this company?',
                        'Describe your key project or internship experience.',
                        'Why are you a strong fit for this role?',
                      ]
                    ).map((qText, i) => (
                      <button
                        key={i}
                        type="button"
                        className="prompt-item"
                        disabled={busy}
                        onClick={() => void askTabAiAnswer(qText)}
                      >
                        <span>{qText}</span>
                        <Icon name="arrow-up" size={14} />
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <>
                  {chatMessages.map((msg) =>
                    msg.role === 'user' ? (
                      <div key={msg.id} className="msg-user">
                        {msg.content}
                      </div>
                    ) : (
                      <div key={msg.id} className="msg-assistant">
                        <div className="msg-assistant-head">
                          <span className="badge">
                            {msg.provider || 'AI'} · {msg.model || 'active'}
                          </span>
                          <button
                            className="btn secondary sm"
                            type="button"
                            onClick={async () => {
                              await navigator.clipboard?.writeText(msg.content);
                              setCopiedMsgId(msg.id);
                              setTimeout(() => setCopiedMsgId(null), 1800);
                            }}
                          >
                            <Icon name={copiedMsgId === msg.id ? 'check' : 'copy'} size={12} />
                            {copiedMsgId === msg.id ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                        <div className="msg-assistant-body">{msg.content}</div>
                        {msg.missingData && msg.missingData.length > 0 && (
                          <div className="badge amber">
                            Missing in profile: {msg.missingData.join(', ')}
                          </div>
                        )}
                      </div>
                    ),
                  )}
                  {busy && (
                    <div className="row muted" style={{ fontSize: 12 }}>
                      <span className="spinner" />
                      <span>Drafting grounded answer…</span>
                    </div>
                  )}
                  <div ref={chatEndRef} />
                </>
              )}
            </div>

            <div className="chat-composer-wrap">
              <div className="chat-composer">
                <textarea
                  className="chat-input"
                  rows={2}
                  value={aiQuestion}
                  onChange={(e) => setAiQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      if (!busy && aiQuestion.trim()) {
                        void askTabAiAnswer();
                      }
                    }
                  }}
                  placeholder="Ask anything about this application…"
                />
                <div className="chat-composer-bar">
                  <div className="row" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className="chat-meta-btn"
                      onClick={() => chrome.tabs.create({ url: `${WEB_URL}/profile` })}
                    >
                      {profiles.find((p) => p.id === selectedProfileId)?.fullName || 'Profile'}
                    </button>
                    <button
                      type="button"
                      className="chat-meta-btn"
                      onClick={startNewApplication}
                      disabled={busy}
                    >
                      <Icon name="plus" size={11} /> New Job
                    </button>
                  </div>
                  <button
                    className="chat-send-btn"
                    type="button"
                    aria-label="Send question"
                    disabled={busy || !aiQuestion.trim()}
                    onClick={() => void askTabAiAnswer()}
                  >
                    {busy ? <span className="spinner" /> : <Icon name="arrow-up" size={15} />}
                  </button>
                </div>
              </div>
            </div>
          </>
        )}

        {screen === 'COMPLETED' && (
          <div className="card done-state">
            <span className="done-icon">
              <Icon name="check" size={28} />
            </span>
            <h2 className="card-title">All done</h2>
            <p className="muted">{submissionMessage}</p>
            <button className="btn block" onClick={startNewApplication} disabled={busy}>
              <Icon name="plus" /> Apply to another job
            </button>
            <div className="action-row">
              <button className="btn secondary" onClick={() => setScreen('DASHBOARD')}>
                Dashboard
              </button>
              <button
                className="btn secondary"
                onClick={() => chrome.tabs.create({ url: `${WEB_URL}/applications` })}
              >
                View applications
              </button>
            </div>
          </div>
        )}

        {screen === 'UNSUPPORTED' && (
          <div className="card">
            <span className="badge amber">
              <Icon name="alert" size={12} /> Not a recognised job form
            </span>
            <h2 className="card-title">We couldn't detect a form here</h2>
            <p className="muted">
              Open a job application page (Greenhouse, Lever, Ashby, Workday, LinkedIn and 50+ more) and try again — or
              save this URL to ApplyJobs and apply manually later.
            </p>
            <button
              className="btn block"
              disabled={busy || !inspected?.url}
              onClick={async () => {
                if (!inspected?.url) return;
                setBusy(true);
                try {
                  await extensionApi('/jobs/import-url', {
                    method: 'POST',
                    body: JSON.stringify({ url: inspected.url }),
                  });
                  setSubmissionMessage('Job URL imported to Discover Jobs.');
                  setScreen('COMPLETED');
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Import failed');
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy && <span className="spinner" />} Save this URL to ApplyJobs
            </button>
            <button className="btn secondary block" onClick={() => setScreen('DASHBOARD')}>
              Back
            </button>
          </div>
        )}
      </main>
      {user && screen !== 'AI_QA' && (
        <footer className="footer-bar">You review every application before it&apos;s submitted.</footer>
      )}
    </div>
  );
}

type IconName =
  | 'sparkles' | 'plus' | 'panel' | 'logout' | 'check' | 'check-circle' | 'alert' | 'info'
  | 'shield' | 'key' | 'scan' | 'bolt' | 'target' | 'list' | 'refresh' | 'copy' | 'file'
  | 'arrow-left' | 'arrow-up';

const ICON_PATHS: Record<IconName, string> = {
  sparkles: 'M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8L12 3zM19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z',
  plus: 'M12 5v14M5 12h14',
  panel: 'M4 5h16v14H4zM15 5v14',
  logout: 'M15 17l5-5-5-5M20 12H9M9 4H5v16h4',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  'check-circle': 'M12 21a9 9 0 100-18 9 9 0 000 18zM8 12.5l3 3 5-6',
  alert: 'M12 3l10 18H2L12 3zM12 10v5M12 18h.01',
  info: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 11v5M12 8h.01',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3zM9 12l2 2 4-4',
  key: 'M14 10a4 4 0 11-3.5 6L3 16v-3h3v-2h2l2.5-2.5A4 4 0 0114 10zM17 8h.01',
  scan: 'M4 8V5a1 1 0 011-1h3M16 4h3a1 1 0 011 1v3M20 16v3a1 1 0 01-1 1h-3M8 20H5a1 1 0 01-1-1v-3M4 12h16',
  bolt: 'M13 2L4 14h7l-1 8 9-12h-7l1-8z',
  target: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 16a4 4 0 100-8 4 4 0 000 8zM12 12h.01',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  refresh: 'M20 11a8 8 0 10-2.3 5.7M20 4v7h-7',
  copy: 'M9 9h11v11H9zM5 15V4h11',
  file: 'M14 3H6a1 1 0 00-1 1v16a1 1 0 001 1h12a1 1 0 001-1V8l-5-5zM14 3v5h5',
  'arrow-left': 'M19 12H5M12 19l-7-7 7-7',
  'arrow-up': 'M12 19V5M5 12l7-7 7 7',
};

function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ flex: 'none' }}
    >
      <path d={ICON_PATHS[name]} />
    </svg>
  );
}

function ScoreRing({ score }: { score: number }) {
  const pct = Math.max(0, Math.min(100, score));
  const r = 40;
  const c = 2 * Math.PI * r;
  const color = pct >= 75 ? 'var(--success)' : pct >= 50 ? 'var(--warn)' : 'var(--danger)';
  return (
    <div className="ring" role="img" aria-label={`Match score ${pct} percent`}>
      <svg width="92" height="92" viewBox="0 0 92 92">
        <circle cx="46" cy="46" r={r} fill="none" stroke="var(--border)" strokeWidth="9" />
        <circle
          cx="46"
          cy="46"
          r={r}
          fill="none"
          stroke={color}
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c - (c * pct) / 100}
          style={{ transition: 'stroke-dashoffset .6s ease' }}
        />
      </svg>
      <div className="num">
        <b style={{ color }}>{pct}%</b>
        <span>match</span>
      </div>
    </div>
  );
}
