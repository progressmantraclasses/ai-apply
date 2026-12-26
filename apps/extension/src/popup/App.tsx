import React, { useEffect, useRef, useState } from 'react';
import type {
  ATSPlatform,
  AuthTokensResponse,
  AutofillDocumentFile,
  AutofillQuotaDto,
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
import {
  API_BASE,
  ApiError,
  clearTokens,
  extensionApi,
  extensionFetchRaw,
  getTokens,
  logoutSession,
  readCachedWorkspace,
  saveTokens,
  tokenUserId,
  type Workspace,
  writeCachedWorkspace,
} from '../lib/api';
import {
  injectContentScript,
  openApplicationForm,
  readyWithin,
  waitForNextStep,
  waitForTabLoad,
  withTimeout,
} from '../lib/wait';
import { linkedInCall, linkedInTabId } from './linkedin-bridge';
import { tryUploadGoogleFormFiles } from '../lib/google-forms-upload';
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

/** Read while React is still starting, so the first paint can already show the workspace. */
const cachedWorkspaceAtStart = readCachedWorkspace();

/** How old the workspace may get before the panel refreshes it when the person comes back to it. */
const WORKSPACE_STALE_MS = 60_000;

const keepOrDefault = <T extends { id: string; isDefault: boolean }>(currentId: string, list: T[]): string =>
  list.some((x) => x.id === currentId) ? currentId : ((list.find((x) => x.isDefault) ?? list[0])?.id ?? '');

const isAuthError = (err: unknown) => err instanceof ApiError && (err.status === 401 || err.status === 403);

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
  /** The job is on screen but still being saved to the account. */
  const [savingJob, setSavingJob] = useState(false);

  const [inspected, setInspected] = useState<InspectResponse | null>(null);
  const [savedJob, setSavedJob] = useState<JobDto | null>(null);
  const [matchResult, setMatchResult] = useState<JobMatchDto | null>(null);
  const [tailoring, setTailoring] = useState(false);
  const [tailorQuota, setTailorQuota] = useState<TailorQuotaDto | null>(null);
  const [tailorLimitHit, setTailorLimitHit] = useState(false);
  const [autofillQuota, setAutofillQuota] = useState<AutofillQuotaDto | null>(null);
  const [autofillLimitHit, setAutofillLimitHit] = useState(false);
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
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  const intentionalLogoutRef = useRef(false);
  const workspaceLoadRef = useRef<{ promise: Promise<Workspace | null> | null; at: number }>({ promise: null, at: 0 });
  const resumeFileRef = useRef<{ key: string; file: Promise<ResumeDto> } | null>(null);
  const coverLetterFileRef = useRef<{ key: string; file: Promise<AutofillDocumentFile | null> } | null>(null);
  const [downloadingDoc, setDownloadingDoc] = useState<'resume' | 'cover' | null>(null);
  const [autoSubmitEnabled, setAutoSubmitEnabled] = useState(false);
  const [autoSubmitNeedsReview, setAutoSubmitNeedsReview] = useState(true);

  useEffect(() => {
    chrome.storage?.local?.get(['jobspirit:autoSubmit', 'jobspirit:autoSubmitNeedsReview'], (res) => {
      if (res && typeof res['jobspirit:autoSubmit'] === 'boolean') {
        setAutoSubmitEnabled(res['jobspirit:autoSubmit']);
      }
      if (res && typeof res['jobspirit:autoSubmitNeedsReview'] === 'boolean') {
        setAutoSubmitNeedsReview(res['jobspirit:autoSubmitNeedsReview']);
      }
    });
  }, []);

  const toggleAutoSubmit = (next: boolean) => {
    setAutoSubmitEnabled(next);
    void chrome.storage?.local?.set({ 'jobspirit:autoSubmit': next }).catch(() => undefined);
  };

  const toggleAutoSubmitNeedsReview = (next: boolean) => {
    setAutoSubmitNeedsReview(next);
    void chrome.storage?.local?.set({ 'jobspirit:autoSubmitNeedsReview': next }).catch(() => undefined);
  };
  const runRef = useRef<AbortController | null>(null);
  /** Goes up when the account changes; an answer that was asked for before that is dropped. */
  const sessionRef = useRef(0);

  const tryPullWebSession = async (): Promise<boolean> => {
    try {
      const res = (await chrome.runtime.sendMessage({ type: 'TRY_PULL_WEB_SESSION' })) as
        | { synced?: boolean }
        | undefined;
      return Boolean(res?.synced);
    } catch {
      return false;
    }
  };

  const applyWorkspace = (w: Workspace) => {
    setUser(w.user);
    if (w.settings) setSettings(w.settings);
    if (w.tailorQuota) setTailorQuota(w.tailorQuota);
    if (w.autofillQuota) setAutofillQuota(w.autofillQuota);
    setProfiles(w.profiles);
    setResumes(w.resumes);
    setSelectedProfileId((id) => keepOrDefault(id, w.profiles));
    setSelectedResumeId((id) => keepOrDefault(id, w.resumes));
    // A background refresh must not pull the person away from the screen they are on.
    setScreen((s) => (s === 'LOGIN' ? 'DASHBOARD' : s));
  };

  const fetchWorkspace = async (): Promise<Workspace | null> => {
    const userId = tokenUserId((await getTokens()).accessToken);
    // The quotas are decoration on two buttons, so they arrive on their own and never hold up the workspace.
    const quota = extensionApi<TailorQuotaDto>('/resumes/tailor-quota').catch(() => null);
    const afQuota = extensionApi<AutofillQuotaDto>('/ai/autofill-quota').catch(() => null);
    const [me, profs, resList] = await Promise.all([
      extensionApi<UserSummary & { settings?: UserSettingsDto }>('/auth/me'),
      extensionApi<CandidateProfileDto[]>('/profiles'),
      extensionApi<ResumeDto[]>('/resumes'),
    ]);
    const stillSignedIn = async () => tokenUserId((await getTokens()).accessToken) === userId;
    // Signed out or switched account while loading: this answer belongs to someone else.
    if (!(await stillSignedIn())) return null;
    const workspace: Workspace = {
      user: me,
      settings: me.settings ?? null,
      profiles: profs,
      resumes: resList,
      tailorQuota: null,
      autofillQuota: null,
    };
    applyWorkspace(workspace);
    void Promise.all([quota, afQuota]).then(async ([q, af]) => {
      if (!(await stillSignedIn())) return;
      if (q) setTailorQuota(q);
      if (af) setAutofillQuota(af);
    });
    return workspace;
  };

  /** Loads the workspace; calls that overlap share one load. */
  const loadWorkspace = (): Promise<Workspace | null> => {
    const load = workspaceLoadRef.current;
    if (!load.promise) {
      load.promise = fetchWorkspace()
        .then((w) => {
          load.at = Date.now();
          return w;
        })
        .finally(() => {
          load.promise = null;
        });
    }
    return load.promise;
  };

  /** Drops everything that belongs to the signed-in person. */
  const resetWorkspace = () => {
    runRef.current?.abort();
    sessionRef.current += 1;
    setBusy(false);
    setTailoring(false);
    setSavingJob(false);
    workspaceLoadRef.current = { promise: null, at: 0 };
    resumeFileRef.current = null;
    coverLetterFileRef.current = null;
    setUser(null);
    setSettings(null);
    setProfiles([]);
    setResumes([]);
    setSelectedProfileId('');
    setSelectedResumeId('');
    setInspected(null);
    setSavedJob(null);
    setMatchResult(null);
    setTailoredResult(null);
    setTailorQuota(null);
    setAutofillQuota(null);
    setTailorLimitHit(false);
    setAutofillLimitHit(false);
    setAnswers({});
    setFillResult(null);
    setChatMessages([]);
    setAiAnswerResult(null);
    setAiQuestion('');
    setSubmissionMessage('');
    setError(null);
    setStatusLog('');
    setScreen('LOGIN');
  };

  // Keep the cached copy in step with what is on screen (new tailored resume, quota used, ...).
  useEffect(() => {
    if (!user) return;
    void writeCachedWorkspace({ user, settings, profiles, resumes, tailorQuota, autofillQuota });
  }, [user, settings, profiles, resumes, tailorQuota, autofillQuota]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        let { accessToken } = await getTokens();
        if (!accessToken) {
          const synced = await tryPullWebSession();
          if (synced) accessToken = (await getTokens()).accessToken;
        }
        if (!accessToken) {
          if (mounted) setScreen('LOGIN');
          return;
        }
        // Show the last known workspace at once, then replace it with fresh data below.
        const cached = await cachedWorkspaceAtStart;
        if (cached && mounted && cached.user.id === tokenUserId(accessToken)) {
          applyWorkspace(cached);
          setCheckingAuth(false);
        }
        try {
          await loadWorkspace();
        } catch (err) {
          const msg = err instanceof Error ? err.message : '';
          if (!isAuthError(err)) {
            // Offline, slow or failing server: the session may be fine, so keep it and say what happened.
            if (mounted) {
              setError(
                /failed to fetch|networkerror|err_connection/i.test(msg)
                  ? `Cannot connect to JobSpirit API (${API_BASE}). Please check your connection and try again.`
                  : msg || 'Could not load your workspace. Please try again.',
              );
            }
            return;
          }
          await clearTokens().catch(() => undefined);
          const recoveredFromWeb = await tryPullWebSession();
          if (recoveredFromWeb) {
            try {
              await loadWorkspace();
              return;
            } catch {
              await clearTokens().catch(() => undefined);
            }
          }
          if (mounted) setScreen('LOGIN');
        }
      } finally {
        if (mounted) setCheckingAuth(false);
      }
    })();

    const onStorageChange = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string,
    ) => {
      if (!mounted || areaName !== 'local' || !changes.accessToken) return;
      const next = changes.accessToken.newValue as string | undefined;
      const prev = changes.accessToken.oldValue as string | undefined;
      if (!next) {
        resetWorkspace();
        return;
      }
      // Auto-sign in (or switch account) when Web Google Sign-In writes fresh tokens;
      // ignore routine 15-minute accessToken refreshes for the same user.
      if (!prev || tokenUserId(next) !== tokenUserId(prev)) {
        if (prev) resetWorkspace();
        setError(null);
        setStatusLog('');
        void loadWorkspace().catch(() => undefined);
      }
    };

    chrome.storage?.onChanged?.addListener(onStorageChange);
    return () => {
      mounted = false;
      chrome.storage?.onChanged?.removeListener(onStorageChange);
    };
  }, []);

  useEffect(() => {
    if (screen !== 'LOGIN' || checkingAuth) return;
    const syncOnFocus = () => {
      if (intentionalLogoutRef.current) return;
      void tryPullWebSession().then(async (synced) => {
        if (!synced) return;
        setError(null);
        setStatusLog('');
        await loadWorkspace().catch(() => undefined);
      });
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') syncOnFocus();
    };
    window.addEventListener('focus', syncOnFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', syncOnFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [screen, checkingAuth]);

  // The side panel stays open for hours while profiles and resumes are edited on the web: refresh on return.
  useEffect(() => {
    if (!user) return;
    const refresh = () => {
      const { promise, at } = workspaceLoadRef.current;
      if (!promise && Date.now() - at > WORKSPACE_STALE_MS) void loadWorkspace().catch(() => undefined);
    };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [user?.id]);

  useEffect(() => {
    if (!profileMenuOpen) return;
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setProfileMenuOpen(false);
    };
    const onWindowBlur = () => setProfileMenuOpen(false);
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [profileMenuOpen]);

  const openWebFeature = (path: string) => {
    setProfileMenuOpen(false);
    void chrome.tabs.create({ url: `${WEB_URL}${path}` });
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    intentionalLogoutRef.current = false;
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
      setOtpDevHint(process.env.NODE_ENV !== 'production' ? (res.devOtp ?? null) : null);
      setStatusLog(
        res.delivery !== 'SMTP' && res.delivery !== 'RESEND'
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
    const session = sessionRef.current;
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
            resumeId: selectedResumeId || undefined,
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
      if (session !== sessionRef.current) return;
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
    const session = sessionRef.current;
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
      if (session !== sessionRef.current) return;

      setInspected(res);
      if (!res?.supported || !res.jobDetails) {
        setScreen('UNSUPPORTED');
        return;
      }

      // Show what was read straight away; the buttons unlock once the job is stored.
      setSavedJob(null);
      setAnswers({}); // answers belong to the page they were written for
      setTailoredResult(null);
      setTailorLimitHit(false);
      setSavingJob(true);
      setScreen('JOB_DETECTED');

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
      if (session !== sessionRef.current) return;
      setSavedJob(job);
    } catch (err) {
      setScreen((s) => (s === 'JOB_DETECTED' ? 'DASHBOARD' : s));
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
      setSavingJob(false);
      setBusy(false);
    }
  };

  const analyzeMatch = async () => {
    if (!savedJob || !selectedProfileId) return;
    const session = sessionRef.current;
    setBusy(true);
    setError(null);
    try {
      const match = await withProgress('Scoring this job against your profile…', extensionApi<JobMatchDto>(`/matching/analyze/${savedJob.id}`, {
        method: 'POST',
        body: JSON.stringify({ profileId: selectedProfileId }),
      }));
      if (session !== sessionRef.current) return;
      setMatchResult(match);
      setScreen('MATCH_DETAILS');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Match analysis failed');
    } finally {
      setStatusLog('');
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

  const rawSendTopFrame = <T,>(tabId: number, payload: { type: string }): Promise<T> =>
    withTimeout(
      chrome.tabs.sendMessage(tabId, payload, { frameId: 0 }) as Promise<T>,
      payload.type === 'AUTOFILL_PAGE' ? 120_000 : 45_000,
      'Page response timed out. Refresh the tab and try again.',
    );

  const sendTabMessage = async <T,>(tabId: number, payload: { type: string; [key: string]: unknown }): Promise<T> => {
    try {
      const res = await rawSendTopFrame<T & { navigated?: boolean }>(tabId, payload);
      if (res && typeof res === 'object' && res.navigated) {
        await waitForTabLoad(tabId, 7000);
        await injectContentScript(tabId);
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
        // Injection waits for the document itself, so there is nothing else to wait for here.
        await injectContentScript(tabId);
        return await rawSendTopFrame<T>(tabId, payload);
      }
      throw err;
    }
  };

  const downloadResumeFile = async (selectedResume: ResumeDto): Promise<ResumeDto> => {
    const fileRes = await extensionFetchRaw(`/resumes/${selectedResume.id}/file`);
    if (!fileRes.ok) throw new Error('Resume file unavailable');
    const bytes = new Uint8Array(await fileRes.arrayBuffer());
    const parts: string[] = [];
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.byteLength; i += chunkSize) {
      parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
    }
    return { ...selectedResume, fileBase64: btoa(parts.join('')) };
  };

  /** The resume with its file attached. The last file is kept, so filling again does not download it again. */
  const fetchResumePayload = (selectedResume: ResumeDto | null): Promise<ResumeDto | null> => {
    if (!selectedResume) return Promise.resolve(null);
    const key = `${selectedResume.id}|${selectedResume.updatedAt}`;
    if (resumeFileRef.current?.key !== key) {
      const file = downloadResumeFile(selectedResume);
      const entry = { key, file };
      resumeFileRef.current = entry;
      file.catch(() => {
        if (resumeFileRef.current === entry) resumeFileRef.current = null;
      });
    }
    // Without the file the form is still filled; the person attaches the resume by hand.
    return resumeFileRef.current!.file.catch(() => selectedResume);
  };

  /** Fetches the latest exported cover letter PDF for a job (if one exists) so cover-letter file inputs auto-attach. */
  const fetchCoverLetterPayload = (jobId?: string | null): Promise<AutofillDocumentFile | null> => {
    if (!jobId) return Promise.resolve(null);
    if (coverLetterFileRef.current?.key !== jobId) {
      const file = (async (): Promise<AutofillDocumentFile | null> => {
        const letters = await extensionApi<Array<{ id: string; companyName?: string; updatedAt?: string }>>(
          `/cover-letters?jobId=${encodeURIComponent(jobId)}`,
        );
        const latest = Array.isArray(letters) ? letters[0] : null;
        if (!latest?.id) return null;
        const pdfRes = await extensionFetchRaw(`/cover-letters/${encodeURIComponent(latest.id)}/export?format=pdf`);
        if (!pdfRes.ok) return null;
        const buf = await pdfRes.arrayBuffer();
        if (buf.byteLength === 0 || buf.byteLength > 10 * 1024 * 1024) return null;
        const bytes = new Uint8Array(buf);
        const parts: string[] = [];
        const chunkSize = 0x8000;
        for (let i = 0; i < bytes.byteLength; i += chunkSize) {
          parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
        }
        const safeCo = (latest.companyName || 'job').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'job';
        return {
          fileName: `Cover_Letter_${safeCo}.pdf`,
          fileType: 'pdf',
          fileBase64: btoa(parts.join('')),
        };
      })().catch(() => null);
      const entry = { key: jobId, file };
      coverLetterFileRef.current = entry;
      file.then((v) => {
        if (!v && coverLetterFileRef.current === entry) coverLetterFileRef.current = null;
      });
    }
    return coverLetterFileRef.current!.file.catch(() => null);
  };

  /** Triggers a browser download so users can attach files manually on portals like Google Drive Picker. */
  const triggerLocalDownload = (docFile: AutofillDocumentFile) => {
    const rawType = (docFile.fileType || '').toLowerCase();
    const isDocx = rawType.includes('docx') || rawType.includes('wordprocessingml') || /\.docx$/i.test(docFile.fileName);
    const mime = isDocx
      ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      : 'application/pdf';
    const bytes = Uint8Array.from(atob(docFile.fileBase64), (c) => c.charCodeAt(0));
    const blob = new Blob([bytes], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = docFile.fileName || (isDocx ? 'resume.docx' : 'resume.pdf');
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const handleDownloadResume = async () => {
    const selectedResume = resumes.find((r) => r.id === selectedResumeId) ?? null;
    if (!selectedResume) {
      setError('Select or upload a resume first.');
      return;
    }
    setDownloadingDoc('resume');
    setError(null);
    try {
      const payload = await fetchResumePayload(selectedResume);
      if (!payload?.fileBase64) throw new Error('Could not download resume file. Please retry.');
      triggerLocalDownload({
        fileName: payload.fileName,
        fileType: payload.fileType,
        fileBase64: payload.fileBase64,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Resume download failed');
    } finally {
      setDownloadingDoc(null);
    }
  };

  const handleDownloadCoverLetter = async () => {
    if (!savedJob?.id) {
      setError('No saved job selected for cover letter download.');
      return;
    }
    setDownloadingDoc('cover');
    setError(null);
    try {
      const payload = await fetchCoverLetterPayload(savedJob.id);
      if (!payload?.fileBase64) throw new Error('No cover letter generated for this job yet.');
      triggerLocalDownload(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cover letter download failed');
    } finally {
      setDownloadingDoc(null);
    }
  };

  const ensureFormOpenAndReady = async (tabId: number, platform?: ATSPlatform, signal?: AbortSignal): Promise<void> => {
    const res = await openApplicationForm(tabId, {
      platform,
      signal,
      trigger: () => sendTabMessage<{ triggered: boolean; error?: string }>(tabId, { type: 'TRIGGER_APPLY', platform }),
      onStage: (stage) =>
        setStatusLog(
          stage === 'choice'
            ? 'Selecting Apply Manually on Workday...'
            : 'Opening application form (Apply / Easy Apply)...',
        ),
    });
    if (!res.ready && res.error) throw new Error(res.error);
  };

  /** Runs a slow server call with a status line that counts the seconds, so a wait never looks like a freeze. */
  const withProgress = async <T,>(label: string, work: Promise<T>): Promise<T> => {
    const startedAt = Date.now();
    setStatusLog(label);
    const id = window.setInterval(
      () => setStatusLog(`${label} ${Math.round((Date.now() - startedAt) / 1000)}s`),
      1000,
    );
    try {
      return await work;
    } finally {
      window.clearInterval(id);
    }
  };

  const readScreenAndMapAllFields = async (
    seedAnswers: Record<string, string> = answers,
    ensureOpen = false,
    overrideResumeId?: string,
    signal?: AbortSignal,
    /** Runs alongside the AI call. With it, a failed AI call is returned as `aiError` instead of thrown. */
    whileMapping?: (schema: FormSchema) => Promise<void>,
  ): Promise<{
    schema: FormSchema;
    mappedAnswers: Record<string, string>;
    aiError?: string;
  }> => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error('No active tab');

    if (ensureOpen) {
      await ensureFormOpenAndReady(tab.id, inspected?.platform, signal);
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
        !/captcha/i.test(`${f.label} ${f.name || ''} ${f.id || ''}`) &&
        (!f.semanticKey ||
          (f.options && f.options.length > 0) ||
          /^(preferredLocations|location|city|state|highestDegree|educationDegree|educationFieldOfStudy|educationSchool|graduationDate|currentCompany|currentDesignation|skills|experienceYears|headline|defaultSource)$/.test(
            f.semanticKey,
          )),
    );

    const nextAnswers = { ...seedAnswers };
    if (targetFields.length > 0) {
      const sidePass = whileMapping?.(schema) ?? Promise.resolve();
      const label = whileMapping
        ? `Filling your saved details, AI answering ${targetFields.length} fields...`
        : `AI analyzing ${targetFields.length} fields & screen options...`;
      const aiCall = withProgress(label, extensionApi<{
        mappedValues: Record<string, string>;
        missingFields: string[];
        provider: string;
        model: string;
      }>('/ai/fill-form', {
        method: 'POST',
        signal,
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
      }));
      // Both must be over before anything else touches the page, whichever one fails.
      const [ai, side] = await Promise.allSettled([aiCall, sidePass]);
      if (side.status === 'rejected') throw side.reason;
      if (ai.status === 'rejected') {
        if (!whileMapping || signal?.aborted) throw ai.reason;
        return { schema, mappedAnswers: nextAnswers, aiError: ai.reason instanceof Error ? ai.reason.message : 'AI is unavailable' };
      }
      const res = ai.value;
      Object.assign(nextAnswers, res.mappedValues ?? {});
      setAnswers(nextAnswers);
      setAiProviderUsed(`${res.provider} (${res.model})`);
    }

    return { schema, mappedAnswers: nextAnswers };
  };

  /** If a refresh is running (popup just opened from its cached copy), fill from its result, not the older copy. */
  const latestWorkspace = async (): Promise<Pick<Workspace, 'profiles' | 'resumes'>> => {
    const loading = workspaceLoadRef.current.promise;
    const fresh = loading ? await withTimeout(loading, 3000, 'slow').catch(() => null) : null;
    return fresh ?? { profiles, resumes };
  };

  const runEndToEndAutoFill = async (resumeOverride?: ResumeDto | null) => {
    const run = new AbortController();
    runRef.current = run;
    const { signal } = run;
    setBusy(true);
    setError(null);
    const latest = await latestWorkspace();
    const profile = latest.profiles.find((p) => p.id === selectedProfileId);
    const selectedResume =
      (resumeOverride && typeof resumeOverride === 'object' && 'id' in resumeOverride
        ? resumeOverride
        : latest.resumes.find((r) => r.id === selectedResumeId)) ?? null;
    if (!profile) {
      setError('Select a candidate profile first');
      setBusy(false);
      return;
    }
    // Downloads alongside the checks and AI mapping below; it is only needed when the form is filled.
    const resumePayloadPromise = fetchResumePayload(selectedResume);
    const coverLetterPromise = fetchCoverLetterPayload(savedJob?.id);
    // One free autofill is used per job, however many steps and passes it takes, and also when it is cut short.
    let filledSoFar = 0;
    let usageRecorded = false;
    const recordUsage = () => {
      if (usageRecorded || !savedJob?.id || filledSoFar === 0) return;
      usageRecorded = true;
      void extensionApi<AutofillQuotaDto>('/ai/autofill/record', {
        method: 'POST',
        body: JSON.stringify({
          jobId: savedJob.id,
          platform: inspected?.platform ?? 'UNKNOWN',
          filledCount: filledSoFar,
        }),
      })
        .then((q) => setAutofillQuota(q))
        .catch(() => undefined);
    };
    try {
      // Gate free autofills server-side before opening/filling a new job (Pro/Max or BYOK = unlimited).
      if (savedJob?.id) {
        try {
          const authz = await extensionApi<AutofillQuotaDto>('/ai/autofill/authorize', {
            method: 'POST',
            body: JSON.stringify({ jobId: savedJob.id }),
          });
          setAutofillQuota(authz);
          setAutofillLimitHit(false);
        } catch (qErr) {
          const msg = qErr instanceof Error ? qErr.message : 'Free autofill limit reached.';
          // A timeout, a dropped connection or a server fault is not "limit reached".
          if (qErr instanceof ApiError && qErr.status < 500 && ![401, 408].includes(qErr.status)) {
            setAutofillLimitHit(true);
            extensionApi<AutofillQuotaDto>(`/ai/autofill-quota?jobId=${encodeURIComponent(savedJob.id)}`)
              .then((q) => setAutofillQuota(q))
              .catch(() => undefined);
          }
          setError(msg);
          setStatusLog('');
          setBusy(false);
          return;
        }
      }

      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) throw new Error('No active tab');
      const tabId = tab.id;

      let combinedFill: FillResult | null = null;
      let rollingAnswers = { ...answers };
      const maxSteps = 8;

      for (let step = 1; step <= maxSteps; step++) {
        const { schema, mappedAnswers, aiError } = await readScreenAndMapAllFields(
          rollingAnswers,
          step === 1,
          selectedResume?.id,
          signal,
          // Saved details go in at once, while the AI works on the rest. The full pass below keeps what is filled.
          async (_screen) => {
            const res = await sendTabMessage<{ fillResult?: FillResult }>(tabId, {
              type: 'AUTOFILL_PAGE',
              profile,
              resume: await readyWithin(resumePayloadPromise, 150),
              coverLetter: await readyWithin(coverLetterPromise, 150),
              // Answers the person already reviewed belong to the first screen and win over saved data.
              answers: step === 1 ? answers : {},
              savedOnly: true,
            }).catch(() => null);
            if (!combinedFill) filledSoFar = res?.fillResult?.filledCount ?? 0;
          },
        );
        signal.throwIfAborted();
        rollingAnswers = mappedAnswers;

        if (schema.fields.length === 0 && step === 1) {
          if (schema.hasCaptcha) {
            combinedFill = {
              platform: inspected?.platform ?? 'UNKNOWN',
              filledCount: 0,
              totalFields: 0,
              details: [],
              missingFields: [],
              warnings: [
                'CAPTCHA / verification detected — please complete it yourself in the tab before continuing.',
              ],
            };
            break;
          }
          throw new Error('No active form or Easy Apply modal found on this page. Click Apply/Easy Apply first.');
        }

        if (schema.fields.length > 0) {
          setStatusLog(`Step ${step}: filling fields, radios, dropdowns & resume...`);
          const res = await sendTabMessage<{ fillResult?: FillResult; error?: string }>(tab.id, {
            type: 'AUTOFILL_PAGE',
            profile,
            resume: await resumePayloadPromise,
            coverLetter: await coverLetterPromise,
            answers: rollingAnswers,
          });
          signal.throwIfAborted();
          if (res.error) throw new Error(res.error);
          if (res.fillResult) {
            let stepFill = res.fillResult;
            if (stepFill.platform === 'GOOGLE_FORMS') {
              const resPayload = await resumePayloadPromise;
              const clPayload = await coverLetterPromise;
              stepFill = await tryUploadGoogleFormFiles(tab.id, stepFill, {
                resume: resPayload?.fileBase64
                  ? { fileName: resPayload.fileName, fileType: resPayload.fileType, fileBase64: resPayload.fileBase64 }
                  : null,
                coverLetter: clPayload,
                onStatus: (msg) => setStatusLog(msg),
                signal,
              });
            }
            if (!combinedFill) {
              combinedFill = {
                ...stepFill,
                details: [...stepFill.details],
                missingFields: [...stepFill.missingFields],
                warnings: [...stepFill.warnings],
              };
            } else {
              combinedFill.filledCount += stepFill.filledCount;
              combinedFill.totalFields += stepFill.totalFields;
              combinedFill.details.push(...stepFill.details);
              combinedFill.missingFields.push(...stepFill.missingFields);
              combinedFill.warnings.push(...stepFill.warnings);
            }
            filledSoFar = combinedFill.filledCount;
          }
        }

        if (schema.hasCaptcha) {
          if (combinedFill && !combinedFill.warnings.some((w) => /captcha|verification detected/i.test(w))) {
            combinedFill.warnings.push(
              'CAPTCHA / verification detected — fields filled; complete it yourself before clicking Next or Submit.',
            );
          }
          break;
        }

        if (aiError) {
          combinedFill?.warnings.push(`AI answers were not available (${aiError}). Only your saved details were filled.`);
          break;
        }

        // Read after filling: an answer can reveal more fields, which must not look like a new step.
        const beforeStatus = await sendTabMessage<{ stepSignature: string; atFinalReview?: boolean }>(tab.id, {
          type: 'GET_FORM_STATUS',
          platform: inspected?.platform,
        });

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
        const { advanced, atFinalReview, error: stepError } = await waitForNextStep(tabId, {
          platform: inspected?.platform,
          previousSignature: beforeStatus?.stepSignature,
          signal,
        });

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
        recordUsage();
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

      const wantsAutoSubmit = autoSubmitEnabled || settings?.automationMode === 'RESTRICTED_AUTOMATION';
      const hasCaptchaWarning = Boolean(combinedFill?.warnings.some((w) => /captcha|verification detected/i.test(w)));
      const allowNeedsReviewSubmit = autoSubmitNeedsReview || settings?.automationMode === 'RESTRICTED_AUTOMATION';
      const missingDataLabels = new Set(
        (combinedFill?.details ?? [])
          .filter((d) => d.status === 'MISSING_DATA')
          .map((d) => d.label),
      );
      const effectiveMissing = allowNeedsReviewSubmit
        ? (combinedFill?.missingFields ?? []).filter((lbl) => missingDataLabels.has(lbl))
        : (combinedFill?.missingFields ?? []);
      const hasBlockingUpload = Boolean(
        combinedFill?.details.some((d) => {
          if (d.status === 'FILLED') return false;
          const reason = d.reason || '';
          if (/resume already uploaded above|not a resume or cover letter field/i.test(reason)) return false;
          const isUploadIssue = /drive picker|add file|attach manually|scripted upload|no resume|no cover letter/i.test(reason);
          if (!isUploadIssue) return false;
          if (!allowNeedsReviewSubmit) return true;
          return d.status === 'MISSING_DATA' || missingDataLabels.has(d.label) || Boolean(combinedFill?.missingFields.includes(d.label));
        }),
      );
      if (
        wantsAutoSubmit &&
        combinedFill &&
        inspected?.supportsAutoSubmit &&
        savedJob?.id &&
        combinedFill.filledCount > 0 &&
        effectiveMissing.length === 0 &&
        !hasCaptchaWarning &&
        !hasBlockingUpload
      ) {
        setStatusLog('All required fields verified — submitting form…');
        const sub = await sendTabMessage<{ submission?: { submitted?: boolean; message?: string; reason?: string } }>(
          tab.id,
          {
            type: 'SUBMIT_PAGE',
            mode: 'RESTRICTED_AUTOMATION',
            explicitUserApproval: true,
          },
        ).catch(() => null);
        if (sub?.submission?.submitted) {
          await extensionApi('/ats/submit', {
            method: 'POST',
            body: JSON.stringify({
              jobId: savedJob.id,
              profileId: selectedProfileId,
              resumeId: selectedResume?.id || null,
              platform: inspected?.platform ?? 'UNKNOWN',
              explicitUserApproval: true,
            }),
          }).catch(() => undefined);
          setFillResult(combinedFill);
          setSubmissionMessage(
            sub.submission.message || 'Form auto-submitted after verifying all required fields.',
          );
          setStatusLog('');
          setScreen('COMPLETED');
          return;
        }
        if (sub?.submission?.message || sub?.submission?.reason) {
          combinedFill.warnings.push(
            sub.submission.message || sub.submission.reason || 'Auto-submit did not confirm — please submit manually.',
          );
        }
      }

      setFillResult(combinedFill);
      setStatusLog('');
      setScreen('REVIEW');
    } catch (err) {
      recordUsage();
      if (signal.aborted) return; // cancelled: the Cancel button already reset the screen
      setError(err instanceof Error ? err.message : 'End-to-end autofill failed');
      setStatusLog('');
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  };

  const downloadResumeById = async (resumeId: string, fileName: string) => {
    try {
      const res = await extensionFetchRaw(`/resumes/${encodeURIComponent(resumeId)}/file?download=1`);
      if (!res.ok) throw new Error('Could not download resume PDF');
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('pdf') && !ct.includes('wordprocessingml') && !ct.includes('octet-stream')) {
        throw new Error('Unexpected file type returned for resume download');
      }
      const len = Number(res.headers.get('content-length') || 0);
      if (len > 10 * 1024 * 1024) throw new Error('Resume file exceeds 10MB safety limit');
      const blob = await res.blob();
      if (blob.size > 10 * 1024 * 1024) throw new Error('Resume file exceeds 10MB safety limit');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName.replace(/^.*[\\/]/, '').replace(/[\u0000-\u001f\u007f"\\/:*?<>|]/g, '_') || 'resume.pdf';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Resume download failed');
    }
  };

  /** This job already has a tailored resume, so pressing the button again asks for a new version of it. */
  const alreadyTailored = Boolean(
    savedJob && (tailoredResult || resumes.some((r) => r.kind === 'TAILORED' && r.jobId === savedJob.id)),
  );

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
      setError('Upload a base resume in JobSpirit Web (Resumes tab) first before tailoring for this job.');
      return;
    }

    const run = new AbortController();
    runRef.current = run;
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
          signal: run.signal,
        });
        setResumes((prev) => prev.map((r) => (r.id === activeSource.id ? activeSource : r)));
      }

      const res = await withProgress(`Generating customized resume PDF for ${savedJob.companyName}…`, extensionApi<{
        resume: ResumeDto;
        changes: Array<{ section: string; label: string; before: string; after: string }>;
        rejected: string[];
        provider: string;
        model: string;
        quota?: TailorQuotaDto;
      }>(`/resumes/${encodeURIComponent(activeSource.id)}/tailor`, {
        method: 'POST',
        signal: run.signal,
        // Without the flag the server may hand back the version it just saved.
        body: JSON.stringify({ jobId: savedJob.id, ...(alreadyTailored ? { regenerate: true } : {}) }),
      }));
      run.signal.throwIfAborted();

      setResumes((prev) => [res.resume, ...prev.filter((r) => r.id !== res.resume.id)]);
      setSelectedResumeId(res.resume.id);
      setTailoredResult(res);
      setTailorLimitHit(false);
      if (res.quota) setTailorQuota(res.quota);
      setAiProviderUsed(`${res.provider} (${res.model})`);
      readyToApply = res.resume;
    } catch (err) {
      if (run.signal.aborted) return;
      const msg = err instanceof Error ? err.message : 'Failed to generate customized resume';
      if (/daily free limit|daily limit|regenerations for this job|customized resumes/i.test(msg)) {
        setTailorLimitHit(true);
        extensionApi<TailorQuotaDto>(`/resumes/tailor-quota?jobId=${encodeURIComponent(savedJob.id)}`)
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
    const run = new AbortController();
    runRef.current = run;
    setBusy(true);
    setError(null);
    try {
      await readScreenAndMapAllFields(answers, true, undefined, run.signal);
      run.signal.throwIfAborted();
      setStatusLog('');
      setScreen('AUTOFILL_ASSISTANT');
    } catch (err) {
      if (run.signal.aborted) return;
      setError(err instanceof Error ? err.message : 'AI full-form mapping failed');
      setStatusLog('');
    } finally {
      if (!run.signal.aborted) setBusy(false);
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
      const [resumePayload, coverLetterPayload, [tab]] = await Promise.all([
        fetchResumePayload(selectedResume),
        fetchCoverLetterPayload(savedJob?.id),
        chrome.tabs.query({ active: true, currentWindow: true }),
      ]);
      if (!tab?.id) throw new Error('No active tab');
      const res = await sendTabMessage<{ fillResult?: FillResult; error?: string }>(tab.id, {
        type: 'AUTOFILL_PAGE',
        profile,
        resume: resumePayload,
        coverLetter: coverLetterPayload,
        answers,
      });
      if (res.error) throw new Error(res.error);
      let finalFill = res.fillResult ?? null;
      if (finalFill && finalFill.platform === 'GOOGLE_FORMS') {
        finalFill = await tryUploadGoogleFormFiles(tab.id, finalFill, {
          resume: resumePayload?.fileBase64
            ? { fileName: resumePayload.fileName, fileType: resumePayload.fileType, fileBase64: resumePayload.fileBase64 }
            : null,
          coverLetter: coverLetterPayload,
          onStatus: (msg) => setStatusLog(msg),
        });
      }
      if (finalFill && finalFill.filledCount > 0 && tab.url) {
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
            filledCount: finalFill.filledCount,
          }),
        }).catch(() => undefined);
      }
      setFillResult(finalFill);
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
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab?.id && inspected?.supportsAutoSubmit) {
          const sub = await sendTabMessage<{ submission?: { submitted?: boolean; message?: string; reason?: string } }>(
            tab.id,
            {
              type: 'SUBMIT_PAGE',
              mode: 'RESTRICTED_AUTOMATION',
              explicitUserApproval: true,
            },
          );
          if (sub && sub.submission && sub.submission.submitted === false) {
            setError(
              sub.submission.message ||
                sub.submission.reason ||
                'Submission was not completed in the page. Please review and submit manually.',
            );
            return;
          }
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
        setSubmissionMessage('Application approved & recorded with timestamp in JobSpirit.');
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
          <span className="logo">JS</span>
          <span>JobSpirit</span>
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
          {typeof chrome !== 'undefined' && chrome.extension?.getViews?.({ type: 'popup' })?.includes(window) ? (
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
                  setError('Right-click the JobSpirit icon and choose "Open side panel".');
                }
              }}
            >
              <Icon name="panel" />
            </button>
          ) : (
            <button
              className="icon-btn"
              type="button"
              title="Open JobSpirit Web App"
              aria-label="Open web dashboard"
              onClick={() => chrome.tabs.create({ url: `${WEB_URL}/dashboard` })}
            >
              <Icon name="external" />
            </button>
          )}
          {user && (
            <div className="profile-menu-wrap" ref={profileMenuRef}>
              <button
                className="profile-trigger"
                type="button"
                title={user.email}
                aria-label="Profile & features menu"
                aria-haspopup="menu"
                aria-expanded={profileMenuOpen}
                onClick={() => setProfileMenuOpen((v) => !v)}
              >
                <span className="profile-avatar-dot">{initial}</span>
                <Icon name="chevron-down" size={12} />
              </button>

              {profileMenuOpen && (
                <div className="profile-dropdown" role="menu" aria-label="Features menu">
                  <div className="profile-dd-head">
                    <strong>
                      {user.displayName ||
                        profiles.find((p) => p.id === selectedProfileId)?.fullName ||
                        'JobSpirit Account'}
                    </strong>
                    <span>{user.email}</span>
                  </div>

                  <div className="profile-dd-section">In Side Panel</div>
                  <button
                    className="profile-dd-item"
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      setError(null);
                      setScreen('DASHBOARD');
                    }}
                  >
                    <span className="profile-dd-item-left">
                      <Icon name="list" size={14} />
                      <span>Dashboard</span>
                    </span>
                  </button>
                  <button
                    className="profile-dd-item"
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      void startNewApplication();
                    }}
                  >
                    <span className="profile-dd-item-left">
                      <Icon name="scan" size={14} />
                      <span>Detect &amp; Autofill Job</span>
                    </span>
                  </button>
                  <button
                    className="profile-dd-item"
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      void openAiQuestionHelper();
                    }}
                  >
                    <span className="profile-dd-item-left">
                      <Icon name="sparkles" size={14} />
                      <span>Ask AI (Tab Q&amp;A)</span>
                    </span>
                  </button>
                  <button
                    className="profile-dd-item"
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      setError(null);
                      setScreen('OUTREACH');
                    }}
                  >
                    <span className="profile-dd-item-left">
                      <Icon name="message" size={14} />
                      <span>LinkedIn DM &amp; Email</span>
                    </span>
                  </button>

                  <div className="profile-dd-sep" />
                  <div className="profile-dd-section">Web Workspace</div>
                  <button
                    className="profile-dd-item"
                    type="button"
                    role="menuitem"
                    onClick={() => openWebFeature('/auto-apply')}
                  >
                    <span className="profile-dd-item-left">
                      <Icon name="bolt" size={14} />
                      <span>Auto-Apply Queue</span>
                    </span>
                    <span className="profile-dd-tag">↗</span>
                  </button>
                  <button
                    className="profile-dd-item"
                    type="button"
                    role="menuitem"
                    onClick={() => openWebFeature('/discover')}
                  >
                    <span className="profile-dd-item-left">
                      <Icon name="target" size={14} />
                      <span>Discover Jobs</span>
                    </span>
                    <span className="profile-dd-tag">↗</span>
                  </button>
                  <button
                    className="profile-dd-item"
                    type="button"
                    role="menuitem"
                    onClick={() => openWebFeature('/email-finder')}
                  >
                    <span className="profile-dd-item-left">
                      <Icon name="mail" size={14} />
                      <span>Email Finder &amp; Validator</span>
                    </span>
                    <span className="profile-dd-tag">↗</span>
                  </button>
                  <button
                    className="profile-dd-item"
                    type="button"
                    role="menuitem"
                    onClick={() => openWebFeature('/resumes')}
                  >
                    <span className="profile-dd-item-left">
                      <Icon name="file" size={14} />
                      <span>Resumes &amp; Tailoring</span>
                    </span>
                    <span className="profile-dd-tag">↗</span>
                  </button>
                  <button
                    className="profile-dd-item"
                    type="button"
                    role="menuitem"
                    onClick={() => openWebFeature('/applications')}
                  >
                    <span className="profile-dd-item-left">
                      <Icon name="check-circle" size={14} />
                      <span>Applications &amp; Cover Letters</span>
                    </span>
                    <span className="profile-dd-tag">↗</span>
                  </button>
                  <button
                    className="profile-dd-item"
                    type="button"
                    role="menuitem"
                    onClick={() => openWebFeature('/profile')}
                  >
                    <span className="profile-dd-item-left">
                      <Icon name="user" size={14} />
                      <span>My Profile</span>
                    </span>
                    <span className="profile-dd-tag">↗</span>
                  </button>
                  <button
                    className="profile-dd-item"
                    type="button"
                    role="menuitem"
                    onClick={() => openWebFeature('/settings')}
                  >
                    <span className="profile-dd-item-left">
                      <Icon name="key" size={14} />
                      <span>AI Keys &amp; Settings</span>
                    </span>
                    <span className="profile-dd-tag">↗</span>
                  </button>

                  <div className="profile-dd-sep" />
                  <button
                    className="profile-dd-item danger"
                    type="button"
                    role="menuitem"
                    onClick={async () => {
                      setProfileMenuOpen(false);
                      intentionalLogoutRef.current = true;
                      await logoutSession();
                      resetWorkspace();
                    }}
                  >
                    <span className="profile-dd-item-left">
                      <Icon name="logout" size={14} />
                      <span>Log out</span>
                    </span>
                  </button>
                </div>
              )}
            </div>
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

      <main
        className={`content${
          screen === 'AI_QA' || screen === 'OUTREACH'
            ? ' chat-mode'
            : screen === 'LOGIN'
              ? ' login-mode'
              : ''
        }`}
      >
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
                  runRef.current?.abort();
                  setTailoring(false);
                  setBusy(false);
                  setStatusLog('');
                }}
              >
                Cancel
              </button>
            )}
          </div>
        )}

        {checkingAuth ? (
          <div className="login-card" style={{ alignItems: 'center', padding: '36px 20px' }}>
            <span className="logo" style={{ width: 42, height: 42, borderRadius: 11, fontSize: 15, fontWeight: 800 }}>
              JS
            </span>
            <div className="row" style={{ gap: 8, color: 'var(--text-2)', fontSize: 13 }}>
              <span className="spinner" /> Connecting your JobSpirit workspace…
            </div>
          </div>
        ) : screen === 'LOGIN' && (
          <form
            className="login-card"
            onSubmit={
              loginMethod === 'password'
                ? handleLogin
                : otpSent
                  ? handleVerifyOtp
                  : handleRequestOtp
            }
          >
            <div className="hero">
              <span className="logo">JS</span>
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
                <Icon name="lock" size={14} />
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
                <Icon name="mail" size={14} />
                Email OTP
              </button>
            </div>

            {authMode === 'register' && (
              <div className="field-group">
                <label htmlFor="ap-name">Full Name</label>
                <div className="input-icon-wrap">
                  <span className="input-icon">
                    <Icon name="user" size={15} />
                  </span>
                  <input
                    id="ap-name"
                    className="input with-icon"
                    type="text"
                    placeholder="Your full name"
                    value={otpFullName}
                    onChange={(e) => setOtpFullName(e.target.value)}
                  />
                </div>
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
              <div className="input-icon-wrap">
                <span className="input-icon">
                  <Icon name="mail" size={15} />
                </span>
                <input
                  id="ap-email"
                  className="input with-icon"
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={loginMethod === 'otp' && otpSent}
                  required
                />
              </div>
            </div>

            {loginMethod === 'password' ? (
              <>
                <div className="field-group">
                  <label htmlFor="ap-pass">Password</label>
                  <div className="input-icon-wrap">
                    <span className="input-icon">
                      <Icon name="lock" size={15} />
                    </span>
                    <input
                      id="ap-pass"
                      className="input with-icon"
                      type="password"
                      autoComplete={authMode === 'register' ? 'new-password' : 'current-password'}
                      placeholder="••••••••"
                      minLength={authMode === 'register' ? 8 : 1}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                    />
                  </div>
                </div>
                <button className="btn block login-cta" type="submit" disabled={busy}>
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
                    {process.env.NODE_ENV !== 'production' && otpDevHint && (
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
                  className="btn block login-cta"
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

            <div className="login-switch">
              <span>New here?</span>
              <button
                className="login-switch-btn"
                type="button"
                disabled={busy}
                onClick={async () => {
                  intentionalLogoutRef.current = false;
                  setError(null);
                  await chrome.tabs.create({ url: `${WEB_URL}/login?mode=signup` });
                }}
              >
                Create an account
                <Icon name="arrow-right" size={13} />
              </button>
            </div>

            <div className="login-divider">Or continue with</div>

            <button
              className="google-btn"
              type="button"
              disabled={busy}
              onClick={async () => {
                intentionalLogoutRef.current = false;
                setError(null);
                const synced = await tryPullWebSession();
                if (synced) {
                  try {
                    await loadWorkspace();
                    return;
                  } catch {
                    await clearTokens().catch(() => undefined);
                  }
                }
                await chrome.tabs.create({ url: `${WEB_URL}/login` });
              }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.1.74-2.51 1.18-4.22 1.18-3.24 0-5.99-2.19-6.97-5.13H1.03v3.14C3.05 21.18 7.21 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.03 14.04A7.18 7.18 0 0 1 4.65 12c0-.71.13-1.4.38-2.04V6.82H1.03A11.96 11.96 0 0 0 0 12c0 1.94.46 3.77 1.03 5.18l4-3.14Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.83c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.19 15.3 0 12 0 7.21 0 3.05 2.82 1.03 6.82l4 3.14C6.01 7.02 8.76 4.83 12 4.83Z"
                />
              </svg>
              Sign in with Google on web
            </button>
          </form>
        )}

        {screen === 'DASHBOARD' && (
          <>
            {/* Card 1: Status & Mode */}
            <div className="card">
              <div className="user-chip">
                <span className="avatar">{initial}</span>
                <div className="meta">
                  <strong>Assistant ready</strong>
                  <span>{user?.email}</span>
                </div>
                <span className="status-pill">
                  <span className="status-pill-dot" aria-hidden="true" />
                  Online
                </span>
              </div>

              {user?.scheduledDeletionAt && (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 10,
                    border: '1px solid rgba(245, 158, 11, 0.45)',
                    background: 'rgba(245, 158, 11, 0.12)',
                    fontSize: 12,
                    lineHeight: 1.45,
                  }}
                >
                  <strong>
                    Deletion scheduled (
                    {Math.max(
                      0,
                      Math.ceil((new Date(user.scheduledDeletionAt).getTime() - Date.now()) / 86_400_000),
                    )}
                    d left)
                  </strong>
                  <div style={{ marginTop: 4, opacity: 0.9 }}>
                    Recover your account before permanent erasure on{' '}
                    {new Date(user.scheduledDeletionAt).toLocaleDateString()}.
                  </div>
                  <button
                    type="button"
                    className="btn sm"
                    style={{ marginTop: 8 }}
                    onClick={() => chrome.tabs.create({ url: `${WEB_URL}/dashboard` })}
                  >
                    Recover Account on Web
                  </button>
                </div>
              )}

              <div className="mode-hint">
                <Icon name="shield" size={14} />
                <span>
                  <strong style={{ color: 'var(--text)' }}>{modeLabel[modeKey] ?? modeKey}</strong> — you
                  always review before submit.
                </span>
              </div>
            </div>

            {/* Card 2: Profile, Resume & AI */}
            <div className="card">
              <div className="field-group">
                <label htmlFor="ap-profile" className="dash-label-icon">
                  <Icon name="user" size={13} />
                  <span>Candidate Profile</span>
                </label>
                <select
                  id="ap-profile"
                  className="select"
                  style={{ height: 40 }}
                  value={selectedProfileId}
                  onChange={(e) => setSelectedProfileId(e.target.value)}
                >
                  {profiles.length === 0 && (
                    <option value="">No profile — create one on the web app</option>
                  )}
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.fullName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field-group">
                <label htmlFor="ap-resume" className="dash-label-icon">
                  <Icon name="file" size={13} />
                  <span>Resume</span>
                </label>
                <select
                  id="ap-resume"
                  className="select"
                  style={{ height: 40 }}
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

              <div className="row between" style={{ paddingTop: 2 }}>
                <span className="row muted" style={{ gap: 6, fontSize: 12.5 }}>
                  <Icon name="sparkles" size={13} />
                  <span>
                    AI: <strong style={{ color: 'var(--text)' }}>{settings?.aiProvider ?? 'auto'}</strong>
                    {settings?.preferences?.aiKeySummary?.hasAnyCustomKey ? ' · personal key' : ''}
                  </span>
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

            {/* Action Buttons (Monochrome Black & White Hierarchy) */}
            <button
              className="btn block dash-cta"
              onClick={inspectActiveTab}
              disabled={busy || !selectedProfileId}
            >
              {busy ? <span className="spinner" /> : <Icon name="scan" size={15} />}
              {busy ? 'Scanning page…' : 'Detect job on this tab & Auto Fill'}
            </button>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12 }}>
              <button
                className="btn secondary block dash-cta"
                type="button"
                onClick={openAiQuestionHelper}
                disabled={busy}
              >
                <Icon name="sparkles" size={14} /> Ask AI to answer a question
              </button>
              <button
                className="btn secondary block dash-cta"
                type="button"
                onClick={() => setScreen('OUTREACH')}
                disabled={busy}
              >
                <Icon name="message" size={14} /> Message a recruiter (LinkedIn / Email)
              </button>
            </div>
          </>
        )}

        {screen === 'JOB_DETECTED' && inspected?.jobDetails && (
          <>
            {/* 1. Detected Role Summary */}
            <div className="card">
              <div className="job-card-head">
                <div className="job-head" style={{ minWidth: 0, flex: 1 }}>
                  <span className="company-mark">
                    {(inspected.jobDetails.companyName || '?').charAt(0).toUpperCase()}
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <h2 className="card-title">{inspected.jobDetails.title}</h2>
                    <p className="muted">
                      {inspected.jobDetails.companyName}
                      {inspected.jobDetails.location ? ` · ${inspected.jobDetails.location}` : ''}
                    </p>
                  </div>
                </div>
                <button
                  className="outreach-mini-btn"
                  type="button"
                  onClick={startNewApplication}
                  disabled={busy}
                  title="Rescan active tab"
                >
                  <Icon name="refresh" size={12} />
                  Rescan
                </button>
              </div>

              <div className="badge-wrap">
                <span className="badge" style={{ borderColor: 'var(--border-strong)', color: 'var(--text)' }}>
                  <Icon name="check" size={11} /> {inspected.displayName || inspected.platform}
                </span>
                <span className="badge">{inspected.formSchema?.fields.length ?? 0} fields</span>
                <span className="badge">
                  {inspected.formSchema?.customQuestions.length ?? 0} custom Qs
                </span>
                {inspected.jobDetails.workMode && (
                  <span className="badge">{inspected.jobDetails.workMode}</span>
                )}
                {inspected.jobDetails.employmentType && (
                  <span className="badge">{inspected.jobDetails.employmentType}</span>
                )}
              </div>

              {inspected.platform === 'GENERIC' && (
                <p className="job-meta-note">
                  Generic web form detected
                  {(() => {
                    try {
                      return inspected.url ? ` on ${new URL(inspected.url).hostname}` : '';
                    } catch {
                      return '';
                    }
                  })()}
                  {' — verify this is your target application before autofilling.'}
                </p>
              )}

              {inspected.formSchema?.hasCaptcha && (
                <div
                  className="banner"
                  style={{
                    background: 'var(--warn-soft)',
                    color: 'var(--warn)',
                    borderColor: 'transparent',
                  }}
                >
                  <Icon name="alert" size={16} />
                  <span className="grow">CAPTCHA detected — verify it manually before submitting.</span>
                </div>
              )}
            </div>

            {/* 2. Resume & Primary Application Actions */}
            <div className="card">
              <p className="section-label">Apply with resume</p>
              {resumes.length > 0 ? (
                <div className="field-group">
                  <div className="row between">
                    <label htmlFor="ap-job-resume">Selected file</label>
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
                  <span className="grow">Upload a base resume on Web to customize &amp; attach.</span>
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
                  ? savingJob
                    ? 'Saving job…'
                    : 'Reading & filling…'
                  : tailoredResult?.resume.id === selectedResumeId
                    ? 'Auto-fill with tailored resume'
                    : autofillQuota && !autofillQuota.isUnlimited
                      ? `Auto-fill application (${autofillQuota.remaining ?? 0}/${autofillQuota.limit ?? 5} left${autofillQuota.period === 'day' ? ' today' : ''})`
                      : 'Auto-fill application'}
              </button>

              {(autofillLimitHit || autofillQuota?.upgradeRequired) && (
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
                    {autofillQuota?.period === 'day' ? 'Today’s autofills are used up.' : 'All your free autofills are used up.'} See the plans, or add your own AI key for unlimited autofills.
                  </span>
                  <div className="action-row">
                    <button
                      type="button"
                      className="btn sm"
                      onClick={() => chrome.tabs.create({ url: `${WEB_URL}/pricing` })}
                    >
                      See plans
                    </button>
                    <button
                      type="button"
                      className="btn secondary sm"
                      onClick={() => chrome.tabs.create({ url: `${WEB_URL}/settings` })}
                    >
                      Setup API Key
                    </button>
                  </div>
                </div>
              )}

              <button
                className="btn secondary block btn-split"
                type="button"
                onClick={() => void tailorResumeAndApply(true)}
                disabled={busy || !resumes.length}
              >
                <span className="btn-split-left">
                  {tailoring ? <span className="spinner" /> : <Icon name="sparkles" size={14} />}
                  <span>
                    {tailoring
                      ? 'Generating tailored resume…'
                      : alreadyTailored
                        ? 'Regenerate tailored resume'
                        : 'Tailor resume & apply'}
                  </span>
                </span>
                {!tailoring && tailorQuota && !tailorQuota.isUnlimited && (
                  <span className="btn-quota-pill">
                    {(tailorQuota.jobTailorCount ?? 0) > 0
                      ? tailorQuota.jobRegenerationsLimit == null
                        ? 'Unlimited'
                        : `${tailorQuota.jobRegenerationsRemaining ?? 0}/${tailorQuota.jobRegenerationsLimit} regens`
                      : `${tailorQuota.remaining ?? 0}/${tailorQuota.dailyLimit ?? 1} job/day`}
                  </span>
                )}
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
                    {tailorQuota?.jobRegenLimitReached
                      ? `Used all ${tailorQuota.jobRegenerationsLimit ?? 3} rewrites for this job.`
                      : `Daily limit of ${tailorQuota?.dailyLimit ?? 1} tailored resume(s) reached.`}{' '}
                    Use your normal resume or see the plans.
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
                      See plans
                    </button>
                  </div>
                </div>
              )}
              {inspected?.supportsAutoSubmit && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 2 }}>
                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 8,
                      fontSize: 12,
                      color: 'var(--text-2)',
                      cursor: 'pointer',
                      userSelect: 'none',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={autoSubmitEnabled}
                      onChange={(e) => toggleAutoSubmit(e.target.checked)}
                      style={{ marginTop: 2 }}
                    />
                    <span>
                      <strong style={{ color: 'var(--text-1)' }}>Auto-submit when complete</strong> — submits when no
                      required fields are missing and no CAPTCHA is present.
                    </span>
                  </label>
                  {autoSubmitEnabled && (
                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: 8,
                        fontSize: 11,
                        color: 'var(--text-2)',
                        cursor: 'pointer',
                        marginLeft: 20,
                        userSelect: 'none',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={autoSubmitNeedsReview}
                        onChange={(e) => toggleAutoSubmitNeedsReview(e.target.checked)}
                        style={{ marginTop: 1 }}
                      />
                      <span>
                        Also auto-submit <strong style={{ color: 'var(--text-1)' }}>NEEDS_REVIEW</strong> items (never
                        bypasses CAPTCHA or missing required fields).
                      </span>
                    </label>
                  )}
                </div>
              )}
            </div>

            {/* 3. Tools & Outreach */}
            <div className="card" style={{ gap: 8 }}>
              <p className="section-label">Review &amp; outreach</p>
              <div className="action-row">
                <button className="btn secondary" onClick={analyzeMatch} disabled={busy}>
                  <Icon name="target" size={14} /> Match score
                </button>
                <button className="btn secondary" onClick={generateSuggestedAnswers} disabled={busy}>
                  <Icon name="list" size={14} /> Review fields
                </button>
              </div>
              <button
                className="btn secondary block"
                type="button"
                onClick={() => setScreen('OUTREACH')}
                disabled={busy}
              >
                <Icon name="message" size={14} /> Message recruiter
              </button>
            </div>
          </>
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
                  ? (tailorQuota.jobTailorCount ?? 0) > 0
                    ? tailorQuota.jobRegenerationsLimit == null
                      ? 'Regenerate tailored resume'
                      : `Regenerate tailored resume (${tailorQuota.jobRegenerationsRemaining ?? 0}/${tailorQuota.jobRegenerationsLimit} left)`
                    : `Generate tailored resume & apply (${tailorQuota.remaining ?? 0}/${tailorQuota.dailyLimit ?? 1} job left)`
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
                  {tailorQuota?.jobRegenLimitReached
                    ? `Used all ${tailorQuota.jobRegenerationsLimit ?? 3} rewrites for this job.`
                    : `Daily limit of ${tailorQuota?.dailyLimit ?? 1} tailored resume(s) reached.`}{' '}
                  Continue with normal resume or upgrade to Pro / Max.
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
                    See plans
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
            {Boolean(
              fillResult?.details?.some(
                (d) =>
                  d.status !== 'FILLED' &&
                  /drive picker|add file|attach manually|scripted upload|download/i.test(d.reason || ''),
              ),
            ) && (
              <div className="action-row">
                <button
                  className="btn secondary"
                  type="button"
                  onClick={() => void handleDownloadResume()}
                  disabled={busy || downloadingDoc !== null || !selectedResumeId}
                >
                  {downloadingDoc === 'resume' ? <span className="spinner" /> : <Icon name="file" size={14} />} Download resume
                </button>
                {savedJob?.id &&
                  fillResult?.details?.some(
                    (d) =>
                      d.status !== 'FILLED' &&
                      /cover/i.test(`${d.label} ${d.reason || ''}`),
                  ) && (
                    <button
                      className="btn secondary"
                      type="button"
                      onClick={() => void handleDownloadCoverLetter()}
                      disabled={busy || downloadingDoc !== null}
                    >
                      {downloadingDoc === 'cover' ? <span className="spinner" /> : <Icon name="file" size={14} />} Download cover letter
                    </button>
                  )}
              </div>
            )}
            <button className="btn success block" onClick={() => confirmAndRecordSubmission(true)} disabled={busy}>
              {busy ? <span className="spinner" /> : <Icon name="check-circle" />}{' '}
              {inspected?.supportsAutoSubmit ? 'Submit form & mark applied' : 'Approve & mark applied'}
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
                        : 'Answers are grounded strictly in your verified JobSpirit profile and resume.'}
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
                              try {
                                await navigator.clipboard?.writeText(msg.content);
                                setCopiedMsgId(msg.id);
                                setTimeout(() => setCopiedMsgId(null), 1800);
                              } catch {
                                setError('Clipboard unavailable — select and copy text manually.');
                              }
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
              save this URL to JobSpirit and apply manually later.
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
              {busy && <span className="spinner" />} Save this URL to JobSpirit
            </button>
            <button className="btn secondary block" onClick={() => setScreen('DASHBOARD')}>
              Back
            </button>
          </div>
        )}
      </main>
      {user && screen !== 'AI_QA' && screen !== 'OUTREACH' && (
        <footer className="footer-bar">
          <span className="row" style={{ justifyContent: 'center', gap: 6 }}>
            <Icon name="info" size={12} />
            <span>Review every application before submitting.</span>
          </span>
        </footer>
      )}
    </div>
  );
}

type IconName =
  | 'sparkles' | 'plus' | 'panel' | 'external' | 'logout' | 'check' | 'check-circle' | 'alert' | 'info'
  | 'shield' | 'key' | 'scan' | 'bolt' | 'target' | 'list' | 'refresh' | 'copy' | 'file'
  | 'arrow-left' | 'arrow-right' | 'arrow-up' | 'lock' | 'mail' | 'user' | 'message' | 'chevron-down';

const ICON_PATHS: Record<IconName, string> = {
  sparkles: 'M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8L12 3zM19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z',
  plus: 'M12 5v14M5 12h14',
  panel: 'M4 5h16v14H4zM15 5v14',
  external: 'M14 4h6v6M10 14L20 4M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6',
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
  'arrow-right': 'M5 12h14M12 5l7 7-7 7',
  'arrow-up': 'M12 19V5M5 12l7-7 7 7',
  lock: 'M7 11V7a5 5 0 0110 0v4M5 11h14v10H5z',
  mail: 'M4 6h16a2 2 0 012 2v8a2 2 0 01-2 2H4a2 2 0 01-2-2V8a2 2 0 012-2zm0 2l8 5 8-5',
  user: 'M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2M12 11a4 4 0 100-8 4 4 0 000 8z',
  message: 'M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z',
  'chevron-down': 'M6 9l6 6 6-6',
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
