import React, { useEffect, useState } from 'react';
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
  UserSettingsDto,
  UserSummary,
} from '@applypilot/shared-types';
import { clearTokens, extensionApi, getTokens, saveTokens } from '../lib/api';

type Screen =
  | 'LOGIN'
  | 'DASHBOARD'
  | 'JOB_DETECTED'
  | 'MATCH_DETAILS'
  | 'AUTOFILL_ASSISTANT'
  | 'AI_QA'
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
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [inspected, setInspected] = useState<InspectResponse | null>(null);
  const [savedJob, setSavedJob] = useState<JobDto | null>(null);
  const [matchResult, setMatchResult] = useState<JobMatchDto | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [aiProviderUsed, setAiProviderUsed] = useState<string>('');
  const [fillResult, setFillResult] = useState<FillResult | null>(null);
  const [submissionMessage, setSubmissionMessage] = useState<string>('');
  const [aiQuestion, setAiQuestion] = useState<string>('');
  const [aiAnswerResult, setAiAnswerResult] = useState<
    (GeneratedAnswerResult & { provider?: string; model?: string }) | null
  >(null);
  const [copiedAnswer, setCopiedAnswer] = useState(false);

  const loadWorkspace = async () => {
    const [me, profs, resList] = await Promise.all([
      extensionApi<UserSummary & { settings?: UserSettingsDto }>('/auth/me'),
      extensionApi<CandidateProfileDto[]>('/profiles'),
      extensionApi<ResumeDto[]>('/resumes'),
    ]);
    setUser(me);
    if (me.settings) setSettings(me.settings);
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
      } catch {
        setScreen('LOGIN');
      }
    })();
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await extensionApi<AuthTokensResponse>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
        skipAuth: true,
      });
      await saveTokens(res.accessToken, res.refreshToken);
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setBusy(false);
    }
  };

  const startNewApplication = async () => {
    setInspected(null);
    setSavedJob(null);
    setMatchResult(null);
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
        if (tab?.id && tab.url && !/^(chrome|edge|about|chrome-extension):/i.test(tab.url)) {
          const res = await sendTabMessage<InspectResponse>(tab.id, { type: 'INSPECT_PAGE' });
          if (res) setInspected(res);
        }
      } catch {
        // Non-blocking: user can still ask AI using profile/resume alone
      }
    }
  };

  const askTabAiAnswer = async () => {
    if (!selectedProfileId) {
      setError('Select a candidate profile first');
      return;
    }
    if (!aiQuestion.trim()) {
      setError('Enter or paste a question from the tab');
      return;
    }
    setBusy(true);
    setError(null);
    setCopiedAnswer(false);
    try {
      const res = await extensionApi<GeneratedAnswerResult & { provider?: string; model?: string }>(
        '/ai/generate-answer',
        {
          method: 'POST',
          body: JSON.stringify({
            profileId: selectedProfileId,
            jobId: savedJob?.id,
            question: aiQuestion.trim(),
            jobDescription:
              inspected?.jobDetails?.description ||
              (inspected?.jobDetails
                ? `${inspected.jobDetails.title} at ${inspected.jobDetails.companyName}`
                : undefined),
          }),
        },
      );
      setAiAnswerResult(res);
      if (res.provider) setAiProviderUsed(`${res.provider} (${res.model || ''})`);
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

      if (tab.url && /^(chrome|edge|about|chrome-extension):/i.test(tab.url)) {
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
      setScreen('JOB_DETECTED');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to inspect current page');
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
          resumeId: selectedResumeId || undefined,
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

  const runEndToEndAutoFill = async () => {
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

      let combinedFill: FillResult | null = null;
      let rollingAnswers = { ...answers };
      const maxSteps = 8;

      for (let step = 1; step <= maxSteps; step++) {
        const { schema, mappedAnswers } = await readScreenAndMapAllFields(rollingAnswers, step === 1);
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
        setSubmissionMessage('Application approved & recorded with timestamp in ApplyPilot.');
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

  return (
    <div className="container">
      <div className="header">
        <div className="brand">
          <span className="logo">AP</span>
          <span>ApplyPilot</span>
        </div>
        <div className="header-actions">
          {user && (
            <>
              <button
                className="btn secondary btn-pill"
                type="button"
                title="Ask AI to answer any question on this tab"
                onClick={openAiQuestionHelper}
                disabled={busy}
              >
                ✨ AI
              </button>
              <button
                className="btn secondary btn-pill"
                type="button"
                title="Start a new application on the active tab"
                onClick={startNewApplication}
                disabled={busy}
              >
                ＋ New
              </button>
            </>
          )}
          <button
            className="btn secondary btn-pill"
            type="button"
            title="Open ApplyPilot in Chrome Side Panel"
            onClick={() => {
              if (windowId && chrome.sidePanel?.open) {
                chrome.sidePanel
                  .open({ windowId })
                  .then(() => window.close())
                  .catch((err) => setError(err instanceof Error ? err.message : 'Side panel unavailable'));
              } else {
                setError('Right-click the ApplyPilot icon and choose "Open side panel".');
              }
            }}
          >
            Side Panel
          </button>
          {user && (
            <button
              className="btn secondary btn-pill"
              onClick={async () => {
                await clearTokens();
                setUser(null);
                setScreen('LOGIN');
              }}
            >
              Logout
            </button>
          )}
        </div>
      </div>

      {error && <div className="error">{error}</div>}
      {statusLog && (
        <div className="status-bar">
          <span className="muted" style={{ color: '#1d4ed8', fontWeight: 600 }}>{statusLog}</span>
          {busy && (
            <button
              className="btn secondary btn-pill"
              type="button"
              onClick={() => {
                setBusy(false);
                setStatusLog('');
              }}
            >
              Reset
            </button>
          )}
        </div>
      )}

      {screen === 'LOGIN' && (
        <form className="card" onSubmit={handleLogin}>
          <strong>Sign in to ApplyPilot</strong>
          <input
            className="input"
            type="email"
            placeholder="demo@applypilot.local"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <input
            className="input"
            type="password"
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          <button className="btn" type="submit" disabled={busy}>
            {busy ? 'Signing in...' : 'Sign In'}
          </button>
        </form>
      )}

      {screen === 'DASHBOARD' && (
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <strong>Assistant Ready</strong>
            <span className="badge">{settings?.automationMode ?? 'APPROVAL'}</span>
          </div>
          <p className="muted">Signed in as {user?.email}</p>
          <label className="muted">Candidate Profile</label>
          <select
            className="select"
            value={selectedProfileId}
            onChange={(e) => setSelectedProfileId(e.target.value)}
          >
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.fullName}
              </option>
            ))}
          </select>
          <label className="muted">Resume Version</label>
          <select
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
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="muted" style={{ fontSize: 11 }}>
              AI: <strong>{settings?.aiProvider ?? 'auto'}</strong>
              {settings?.preferences?.aiKeySummary?.hasAnyCustomKey ? ' (Personal Key ✓)' : ''}
            </span>
            <button
              className="btn secondary btn-pill"
              type="button"
              onClick={() => chrome.tabs.create({ url: 'http://localhost:3000/settings' })}
            >
              🔑 API Keys
            </button>
          </div>
          <button className="btn" onClick={inspectActiveTab} disabled={busy}>
            {busy ? 'Scanning Page...' : 'Detect Job on Current Tab'}
          </button>
          <button className="btn secondary" type="button" onClick={openAiQuestionHelper} disabled={busy}>
            ✨ Ask AI Answer on Current Tab
          </button>
        </div>
      )}

      {screen === 'JOB_DETECTED' && inspected?.jobDetails && (
        <div className="card">
          <span className="badge green">{inspected.displayName || inspected.platform} Detected</span>
          <strong className="card-title">{inspected.jobDetails.title}</strong>
          <span className="muted">{inspected.jobDetails.companyName}</span>
          <span className="muted">
            Detected Fields: {inspected.formSchema?.fields.length ?? 0} • Custom Questions:{' '}
            {inspected.formSchema?.customQuestions.length ?? 0}
          </span>
          {inspected.formSchema?.hasCaptcha && (
            <span className="badge amber">CAPTCHA detected — manual verification required</span>
          )}
          <button className="btn" onClick={runEndToEndAutoFill} disabled={busy}>
            {busy ? 'Reading & Filling...' : 'Read Screen & Auto-Fill End-to-End'}
          </button>
          <div className="action-row">
            <button className="btn secondary" onClick={analyzeMatch} disabled={busy}>
              Check Match Score
            </button>
            <button className="btn secondary" onClick={generateSuggestedAnswers} disabled={busy}>
              Review Fields First
            </button>
          </div>
          <div className="action-row">
            <button className="btn secondary" type="button" onClick={openAiQuestionHelper} disabled={busy}>
              ✨ Ask AI
            </button>
            <button className="btn secondary" type="button" onClick={startNewApplication} disabled={busy}>
              ＋ Apply New
            </button>
          </div>
        </div>
      )}

      {screen === 'MATCH_DETAILS' && matchResult && (
        <div className="card">
          <span className="badge green">Job Match: {matchResult.matchScore}%</span>
          <p className="muted">{matchResult.explanation}</p>
          <div>
            <strong style={{ fontSize: 12 }}>Matched Skills:</strong>
            <p className="muted">{matchResult.matchedSkills.join(', ') || 'None'}</p>
          </div>
          <div>
            <strong style={{ fontSize: 12 }}>Missing Skills:</strong>
            <p className="muted">{matchResult.missingSkills.join(', ') || 'None'}</p>
          </div>
          <button className="btn" onClick={generateSuggestedAnswers} disabled={busy}>
            Proceed to Autofill Assistant
          </button>
        </div>
      )}

      {screen === 'AUTOFILL_ASSISTANT' && inspected?.formSchema && (
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <strong>Full Form Assistant ({inspected.formSchema.fields.length} fields)</strong>
            {aiProviderUsed && <span className="badge">{aiProviderUsed}</span>}
          </div>
          <p className="muted">
            Profile fields (name, email, phone, education, links, resume) fill automatically. Review AI-mapped answers below:
          </p>
          <div style={{ maxHeight: 280, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
            {inspected.formSchema.fields
              .filter((f) => f.type !== 'file' && !f.semanticKey)
              .map((q) => (
                <div key={q.id}>
                  <label className="muted">
                    {q.label} {q.required ? '*' : ''}
                  </label>
                  <textarea
                    className="textarea"
                    rows={2}
                    value={answers[q.id] ?? ''}
                    onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })}
                    placeholder={q.options?.length ? `Options: ${q.options.slice(0, 4).join(', ')}` : 'Enter verified answer...'}
                  />
                </div>
              ))}
          </div>
          <button className="btn" onClick={runAutofill} disabled={busy}>
            {busy ? 'Filling Entire Form...' : 'Fill Entire Form on Page'}
          </button>
        </div>
      )}

      {screen === 'REVIEW' && (
        <div className="card">
          <strong>Application Review</strong>
          <p className="muted">
            Job: {inspected?.jobDetails?.title} at {inspected?.jobDetails?.companyName}
          </p>
          <p className="muted">
            Resume: {resumes.find((r) => r.id === selectedResumeId)?.fileName ?? 'None attached'}
          </p>
          <p className="muted">
            Filled {fillResult?.filledCount ?? 0} of {fillResult?.totalFields ?? 0} fields.
          </p>
          {Boolean(fillResult?.details?.length) && (
            <div className="review-list">
              {fillResult?.details.map((d, idx) => (
                <div key={`${d.fieldId}-${idx}`} className="review-row">
                  <span>
                    {d.status === 'FILLED' ? '✅' : '⚠️'} {d.label}
                  </span>
                  <span className="muted" style={{ maxWidth: 145, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {d.value ? String(d.value) : d.status}
                  </span>
                </div>
              ))}
            </div>
          )}
          {fillResult?.warnings?.map((w, idx) => (
            <span key={idx} className="badge amber">
              {w}
            </span>
          ))}
          {Boolean(fillResult?.missingFields.length) && (
            <span className="badge amber">
              Needs manual input: {fillResult?.missingFields.join(', ')}
            </span>
          )}
          <button className="btn" onClick={() => confirmAndRecordSubmission(true)} disabled={busy}>
            Approve & Mark Applied
          </button>
          <button
            className="btn secondary"
            onClick={() => confirmAndRecordSubmission(false)}
            disabled={busy}
          >
            Save as Awaiting Approval
          </button>
          <div className="action-row">
            <button className="btn secondary" type="button" onClick={runEndToEndAutoFill} disabled={busy}>
              ↻ Refill
            </button>
            <button className="btn secondary" type="button" onClick={openAiQuestionHelper} disabled={busy}>
              ✨ Ask AI
            </button>
            <button className="btn secondary" type="button" onClick={startNewApplication} disabled={busy}>
              ＋ Apply New
            </button>
          </div>
        </div>
      )}

      {screen === 'AI_QA' && (
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <strong className="card-title">✨ Ask AI Answer</strong>
            <button
              className="btn secondary btn-pill"
              type="button"
              onClick={() => chrome.tabs.create({ url: 'http://localhost:3000/settings' })}
            >
              🔑 Keys
            </button>
          </div>
          {inspected?.jobDetails && (
            <span className="muted" style={{ fontSize: 11 }}>
              Tab Context: {inspected.jobDetails.title} at {inspected.jobDetails.companyName}
            </span>
          )}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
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
                className="btn secondary"
                style={{ fontSize: 10, padding: '3px 6px' }}
                onClick={() => setAiQuestion(qText)}
              >
                {qText.length > 34 ? `${qText.slice(0, 32)}…` : qText}
              </button>
            ))}
          </div>
          <textarea
            className="textarea"
            rows={2}
            value={aiQuestion}
            onChange={(e) => setAiQuestion(e.target.value)}
            placeholder="Type or paste any question from the current job tab..."
          />
          <button className="btn" type="button" onClick={askTabAiAnswer} disabled={busy}>
            {busy ? 'Generating with Your AI...' : 'Generate Answer'}
          </button>
          {aiAnswerResult && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="badge green">
                  {aiAnswerResult.provider || 'AI'} ({aiAnswerResult.model || 'active'})
                </span>
                <button
                  className="btn secondary btn-pill"
                  type="button"
                  onClick={async () => {
                    if (aiAnswerResult.suggestedAnswer) {
                      await navigator.clipboard?.writeText(aiAnswerResult.suggestedAnswer);
                      setCopiedAnswer(true);
                    }
                  }}
                >
                  {copiedAnswer ? 'Copied ✓' : '📋 Copy'}
                </button>
              </div>
              <textarea
                className="textarea"
                rows={4}
                value={aiAnswerResult.suggestedAnswer ?? 'Not enough verified profile data to answer safely.'}
                onChange={(e) =>
                  setAiAnswerResult({ ...aiAnswerResult, suggestedAnswer: e.target.value })
                }
              />
            </div>
          )}
          <div className="action-row">
            <button
              className="btn secondary"
              type="button"
              onClick={() => setScreen(inspected?.jobDetails ? 'JOB_DETECTED' : 'DASHBOARD')}
            >
              Back
            </button>
            <button className="btn secondary" type="button" onClick={startNewApplication} disabled={busy}>
              ＋ Apply New
            </button>
          </div>
        </div>
      )}

      {screen === 'COMPLETED' && (
        <div className="card">
          <span className="badge green">Recorded</span>
          <p className="muted">{submissionMessage}</p>
          <div className="action-row">
            <button className="btn" onClick={startNewApplication} disabled={busy}>
              ＋ Apply New Job
            </button>
            <button className="btn secondary" onClick={() => setScreen('DASHBOARD')}>
              Dashboard
            </button>
          </div>
        </div>
      )}

      {screen === 'UNSUPPORTED' && (
        <div className="card">
          <span className="badge amber">Unsupported ATS Page</span>
          <p className="muted">
            This page is not a recognized Greenhouse, Lever, Ashby, Workday, or LinkedIn job form.
            You can still import the URL into ApplyPilot and complete it manually.
          </p>
          <button
            className="btn"
            onClick={async () => {
              if (inspected?.url) {
                await extensionApi('/jobs/import-url', {
                  method: 'POST',
                  body: JSON.stringify({ url: inspected.url }),
                });
                setSubmissionMessage('Job URL imported to Discover Jobs.');
                setScreen('COMPLETED');
              }
            }}
          >
            Import Current URL to ApplyPilot
          </button>
          <button className="btn secondary" onClick={() => setScreen('DASHBOARD')}>
            Back
          </button>
        </div>
      )}
    </div>
  );
}
