import type {
  ATSPlatform,
  AutoApplyQueueItemDto,
  AutomationMode,
  CandidateProfileDto,
  FillResult,
  FormSchema,
  JobDetails,
  ResumeDto,
  UserSettingsDto,
  UserSummary,
} from '@applypilot/shared-types';
import { extensionApi, getTokens, saveTokens } from '../lib/api';
import {
  DISCOVERY_PLATFORMS,
  type DiscoveryRequest,
  clearDiscovery,
  getDiscoveryState,
  runDiscovery,
  stopDiscovery,
} from './discovery';

const API_BASE = process.env.VITE_API_URL || 'http://localhost:4000/api/v1';
const WEB_URL = (process.env.VITE_WEB_URL || 'http://localhost:3000').replace(/\/+$/, '');

interface BatchItemResult {
  itemId: string;
  jobTitle: string;
  companyName: string;
  status: string;
  message?: string;
}

interface BatchState {
  running: boolean;
  stopRequested: boolean;
  total: number;
  completed: number;
  currentIndex: number;
  currentItemId: string | null;
  currentJobLabel: string | null;
  currentStep: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  results: BatchItemResult[];
  lastError: string | null;
}

interface InspectResponse {
  supported: boolean;
  platform: ATSPlatform;
  displayName?: string;
  supportsAutoSubmit?: boolean;
  url?: string;
  jobDetails?: JobDetails;
  formSchema?: FormSchema;
}

let batchState: BatchState = {
  running: false,
  stopRequested: false,
  total: 0,
  completed: 0,
  currentIndex: 0,
  currentItemId: null,
  currentJobLabel: null,
  currentStep: null,
  startedAt: null,
  finishedAt: null,
  results: [],
  lastError: null,
};

async function persistAndBroadcastBatch() {
  await chrome.storage.local.set({ applypilotBatchState: batchState }).catch(() => undefined);
  const webUrls = Array.from(new Set([`${WEB_URL}/*`, 'http://localhost:3000/*', 'http://127.0.0.1:3000/*']));
  const webTabs = await chrome.tabs
    .query({ url: webUrls })
    .catch(() => []);
  for (const t of webTabs) {
    if (t.id) {
      chrome.tabs.sendMessage(t.id, { type: 'BATCH_PROGRESS', status: batchState }).catch(() => undefined);
    }
  }
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(parts.join(''));
}

async function fetchResumePayload(resume: ResumeDto | null): Promise<ResumeDto | null> {
  if (!resume) return null;
  try {
    const { accessToken } = await getTokens();
    const res = await fetch(`${API_BASE}/resumes/${resume.id}/file`, {
      headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
    });
    if (res.ok) {
      const buf = await res.arrayBuffer();
      return { ...resume, fileBase64: arrayBufferToBase64(buf) };
    }
  } catch {
    // Graceful fallback cleanly
  }
  return resume;
}

async function waitForTabComplete(tabId: number, timeoutMs = 20000): Promise<void> {
  const existing = await chrome.tabs.get(tabId).catch(() => null);
  if (existing?.status === 'complete') {
    await new Promise((r) => setTimeout(r, 1100));
    return;
  }

  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      resolve();
    }, timeoutMs);

    const onUpdated = (updatedTabId: number, info: chrome.tabs.TabChangeInfo) => {
      if (updatedTabId === tabId && info.status === 'complete') {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        resolve();
      }
    };
    chrome.tabs.onUpdated.addListener(onUpdated);
  });

  await new Promise((r) => setTimeout(r, 1200));
}

async function injectContentScript(tabId: number): Promise<void> {
  const manifest = chrome.runtime.getManifest();
  const scriptFile = manifest.content_scripts?.[0]?.js?.[0] || 'dist/content.js';
  await chrome.scripting.executeScript({
    target: { tabId, frameIds: [0] },
    files: [scriptFile],
  });
}

const CAPTCHA_MIN_CONFIDENCE = 0.6;
const CAPTCHA_MAX_ATTEMPTS = 2;

/**
 * Tries to solve a simple text-image CAPTCHA: screenshot of the image -> Gemini (via our API) -> type the answer.
 * 'none'   = no simple image captcha on the page (nothing to do)
 * 'solved' = answer typed into the captcha input
 * 'failed' = captcha present but we could not read/solve it (caller must fall back to the user)
 * We cannot verify the answer server-side from here; the page's own validation / the user's final review does that.
 */
async function trySolveTextCaptcha(tabId: number): Promise<'none' | 'solved' | 'failed'> {
  for (let attempt = 1; attempt <= CAPTCHA_MAX_ATTEMPTS; attempt++) {
    const cap = await sendToTab<{
      captcha?: { found: boolean; imageBase64?: string; mimeType?: string; hint?: string };
    }>(tabId, { type: 'CAPTCHA_CAPTURE' }).catch(() => null);
    if (!cap?.captcha?.found) return 'none';
    if (!cap.captcha.imageBase64) return 'failed';

    try {
      const solved = await extensionApi<{ answer: string; confidence: number }>('/ai/solve-captcha', {
        method: 'POST',
        body: JSON.stringify({
          imageBase64: cap.captcha.imageBase64,
          mimeType: cap.captcha.mimeType || 'image/png',
          kind: 'text',
          prompt: cap.captcha.hint || undefined,
        }),
      });
      if (!solved.answer || solved.confidence < CAPTCHA_MIN_CONFIDENCE) continue;
      const fill = await sendToTab<{ filled?: boolean }>(tabId, { type: 'CAPTCHA_FILL', text: solved.answer }).catch(
        () => null,
      );
      if (fill?.filled) return 'solved';
    } catch {
      // No Gemini key / quota / network: stop retrying and let the user finish it manually.
      return 'failed';
    }
  }
  return 'failed';
}

async function sendToTab<T>(tabId: number, payload: unknown, timeoutMs = 45000): Promise<T> {
  const callOnce = () => {
    const timer = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Tab response timed out')), timeoutMs),
    );
    return Promise.race([
      chrome.tabs.sendMessage(tabId, payload, { frameId: 0 }) as Promise<T>,
      timer,
    ]);
  };

  try {
    return await callOnce();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/receiving end does not exist|could not establish connection|message port closed/i.test(msg)) {
      await injectContentScript(tabId);
      await new Promise((r) => setTimeout(r, 300));
      return await callOnce();
    }
    throw err;
  }
}

async function ensureFormOpen(
  tabId: number,
  platform?: ATSPlatform,
): Promise<{ ready: boolean; authRequired?: boolean; error?: string }> {
  const initial = await sendToTab<{ ready: boolean; stepSignature?: string; error?: string }>(tabId, {
    type: 'GET_FORM_STATUS',
    platform,
  }).catch((): { ready: boolean; stepSignature?: string; error?: string } => ({ ready: false }));

  if (initial?.stepSignature === 'auth-required' && initial.error) {
    return { ready: false, authRequired: true, error: initial.error };
  }
  if (initial?.ready) return { ready: true };

  const trigger = await sendToTab<{ triggered: boolean; error?: string }>(tabId, {
    type: 'TRIGGER_APPLY',
    platform,
  }).catch((): { triggered: boolean; error?: string } => ({ triggered: false }));

  if (!trigger?.triggered) {
    return { ready: false, error: trigger?.error };
  }

  let clickedSecondaryChoice = false;
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 350));
    const info = await chrome.tabs.get(tabId).catch(() => null);
    if (info?.status === 'loading') {
      await waitForTabComplete(tabId, 12000);
    }
    const status = await sendToTab<{ ready: boolean; stepSignature?: string; error?: string }>(tabId, {
      type: 'GET_FORM_STATUS',
      platform,
    }).catch(() => null);
    if (!status) continue;
    if (status.stepSignature === 'auth-required' && status.error) {
      return { ready: false, authRequired: true, error: status.error };
    }
    if (status.ready) {
      await new Promise((r) => setTimeout(r, 400));
      return { ready: true };
    }
    if (status.stepSignature === 'apply-choice-open' && !clickedSecondaryChoice) {
      clickedSecondaryChoice = true;
      await sendToTab(tabId, { type: 'TRIGGER_APPLY', platform }).catch(() => undefined);
    }
  }

  return { ready: false };
}

async function processSingleQueueItem(
  item: AutoApplyQueueItemDto,
  options: { fallbackToNormal: boolean; openTabsInBackground: boolean },
  automationMode: AutomationMode,
) {
  const jobLabel = `${item.job?.title ?? 'Job'} @ ${item.job?.companyName ?? 'Company'}`;
  batchState.currentItemId = item.id;
  batchState.currentJobLabel = jobLabel;
  batchState.currentStep = 'Preparing profile & resume…';
  await persistAndBroadcastBatch();

  let prepared: {
    item: AutoApplyQueueItemDto;
    profile: CandidateProfileDto;
    resume: ResumeDto | null;
    usedNormalFallback: boolean;
    upgradeSuggested: boolean;
    upgradeRequired: boolean;
    warnings: string[];
    isInternalPortalJob?: boolean;
  };

  try {
    prepared = await extensionApi(`/auto-apply/queue/${item.id}/prepare`, {
      method: 'POST',
      body: JSON.stringify({ fallbackToNormal: options.fallbackToNormal }),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Preparation failed';
    await extensionApi(`/auto-apply/queue/${item.id}/result`, {
      method: 'PATCH',
      body: JSON.stringify({
        status: 'FAILED',
        filledCount: 0,
        totalFields: 0,
        errorMessage: message,
      }),
    }).catch(() => undefined);
    batchState.results.push({
      itemId: item.id,
      jobTitle: item.job?.title ?? 'Job',
      companyName: item.job?.companyName ?? 'Company',
      status: 'FAILED',
      message,
    });
    return;
  }

  if (prepared.upgradeRequired) {
    batchState.results.push({
      itemId: item.id,
      jobTitle: item.job?.title ?? 'Job',
      companyName: item.job?.companyName ?? 'Company',
      status: 'NEEDS_USER',
      message: prepared.warnings?.[0] || 'Daily 5/5 tailored limit reached — Upgrade to Pro or enable Normal Resume fallback.',
    });
    return;
  }

  if (prepared.isInternalPortalJob) {
    batchState.currentStep = 'Applying directly on ApplyJobs Portal…';
    await persistAndBroadcastBatch();
    try {
      const updated = await extensionApi<AutoApplyQueueItemDto>(
        `/auto-apply/queue/${item.id}/apply-internal`,
        { method: 'POST' },
      );
      batchState.results.push({
        itemId: item.id,
        jobTitle: item.job?.title ?? 'Job',
        companyName: item.job?.companyName ?? 'Company',
        status: updated.status,
        message:
          updated.status === 'APPLIED'
            ? 'Applied directly on ApplyJobs'
            : updated.errorMessage || 'Answer custom questions on Job Board',
      });
    } catch (err) {
      batchState.results.push({
        itemId: item.id,
        jobTitle: item.job?.title ?? 'Job',
        companyName: item.job?.companyName ?? 'Company',
        status: 'NEEDS_USER',
        message: err instanceof Error ? err.message : 'Complete custom questions on Job Board',
      });
    }
    return;
  }

  const targetUrl = item.job?.applicationUrl;
  if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
    const message = 'Invalid application URL on job';
    await extensionApi(`/auto-apply/queue/${item.id}/result`, {
      method: 'PATCH',
      body: JSON.stringify({
        status: 'FAILED',
        filledCount: 0,
        totalFields: 0,
        errorMessage: message,
      }),
    }).catch(() => undefined);
    batchState.results.push({
      itemId: item.id,
      jobTitle: item.job?.title ?? 'Job',
      companyName: item.job?.companyName ?? 'Company',
      status: 'FAILED',
      message,
    });
    return;
  }

  const resumePayload = await fetchResumePayload(prepared.resume);
  batchState.currentStep = `Opening ${targetUrl} in Chrome…`;
  await persistAndBroadcastBatch();

  const tab = await chrome.tabs.create({
    url: targetUrl,
    active: !options.openTabsInBackground,
  });
  if (!tab.id) {
    await extensionApi(`/auto-apply/queue/${item.id}/result`, {
      method: 'PATCH',
      body: JSON.stringify({
        status: 'FAILED',
        filledCount: 0,
        totalFields: 0,
        errorMessage: 'Failed to open browser tab',
      }),
    }).catch(() => undefined);
    return;
  }

  try {
    await waitForTabComplete(tab.id);
    await injectContentScript(tab.id);
    await new Promise((r) => setTimeout(r, 400));

    const platform = (item.job?.atsPlatform as ATSPlatform | undefined) ?? undefined;
    const openState = await ensureFormOpen(tab.id, platform);
    if (openState.authRequired) {
      const tabInfo = await chrome.tabs.get(tab.id).catch(() => null);
      await extensionApi(`/auto-apply/queue/${item.id}/result`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: 'NEEDS_USER',
          filledCount: 0,
          totalFields: 0,
          tabUrl: tabInfo?.url || targetUrl,
          errorMessage: openState.error || 'Site sign-in required in open tab.',
          warnings: prepared.warnings,
          usedNormalFallback: prepared.usedNormalFallback,
          upgradeSuggested: prepared.upgradeSuggested,
        }),
      }).catch(() => undefined);
      batchState.results.push({
        itemId: item.id,
        jobTitle: item.job?.title ?? 'Job',
        companyName: item.job?.companyName ?? 'Company',
        status: 'NEEDS_USER',
        message: 'Sign-in required — switch to open tab & retry',
      });
      return;
    }

    let combinedFill: FillResult | null = null;
    const rollingAnswers: Record<string, string> = {};
    let latestSupportsAutoSubmit = false;
    let captchaHit = false;

    for (let step = 1; step <= 8; step++) {
      if (batchState.stopRequested) break;

      batchState.currentStep = `Step ${step}: inspecting form fields & options…`;
      await persistAndBroadcastBatch();

      const inspectRes = await sendToTab<InspectResponse>(tab.id, {
        type: 'INSPECT_PAGE',
        inspectOptions: true,
        prepare: step === 1,
      }).catch(() => null);

      latestSupportsAutoSubmit = Boolean(inspectRes?.supportsAutoSubmit);
      const schema = inspectRes?.formSchema;

      if (schema?.hasCaptcha) {
        captchaHit = true;
      }

      if (!schema || schema.fields.length === 0) {
        if (step === 1) {
          break;
        }
        break;
      }

      const targetFields = schema.fields.filter(
        (f) =>
          f.type !== 'file' &&
          f.label &&
          f.label.trim().length >= 2 &&
          (!f.semanticKey || (f.options && f.options.length > 0)),
      );

      if (targetFields.length > 0) {
        batchState.currentStep = `Step ${step}: AI mapping ${targetFields.length} fields…`;
        await persistAndBroadcastBatch();
        try {
          const aiRes = await extensionApi<{ mappedValues: Record<string, string> }>('/ai/fill-form', {
            method: 'POST',
            body: JSON.stringify({
              profileId: prepared.profile.id,
              resumeId: prepared.resume?.id || undefined,
              jobId: item.jobId,
              fields: targetFields,
              screenText: schema.screenText,
              jobTitle: inspectRes?.jobDetails?.title || item.job?.title,
              companyName: inspectRes?.jobDetails?.companyName || item.job?.companyName,
              jobDescription: inspectRes?.jobDetails?.description || item.job?.description,
            }),
          });
          Object.assign(rollingAnswers, aiRes.mappedValues ?? {});
        } catch {
          // Proceed with profile/rules-based autofill even if AI mapping throttles
        }
      }

      const beforeStatus = await sendToTab<{ stepSignature: string; atFinalReview?: boolean }>(tab.id, {
        type: 'GET_FORM_STATUS',
        platform: inspectRes?.platform ?? platform,
      }).catch(() => ({ stepSignature: 'unknown' }));

      batchState.currentStep = `Step ${step}: autofilling fields & attaching resume…`;
      await persistAndBroadcastBatch();

      const fillResp = await sendToTab<{ fillResult?: FillResult; error?: string }>(tab.id, {
        type: 'AUTOFILL_PAGE',
        profile: prepared.profile,
        resume: resumePayload,
        answers: rollingAnswers,
      }).catch((e) => ({ error: e instanceof Error ? e.message : 'Autofill failed' }) as { fillResult?: FillResult; error?: string });

      if (fillResp?.error && step === 1) {
        throw new Error(fillResp.error);
      }

      if (fillResp?.fillResult) {
        if (!combinedFill) {
          combinedFill = {
            ...fillResp.fillResult,
            details: [...fillResp.fillResult.details],
            missingFields: [...fillResp.fillResult.missingFields],
            warnings: [...fillResp.fillResult.warnings],
          };
        } else {
          combinedFill.filledCount += fillResp.fillResult.filledCount;
          combinedFill.totalFields += fillResp.fillResult.totalFields;
          combinedFill.details.push(...fillResp.fillResult.details);
          combinedFill.missingFields.push(...fillResp.fillResult.missingFields);
          combinedFill.warnings.push(...fillResp.fillResult.warnings);
        }
      }

      // Simple image captchas: screenshot -> Gemini -> type answer. reCAPTCHA/hCaptcha/Turnstile stay manual.
      batchState.currentStep = `Step ${step}: checking for CAPTCHA…`;
      await persistAndBroadcastBatch();
      const captchaOutcome = await trySolveTextCaptcha(tab.id);
      if (captchaOutcome === 'failed') {
        captchaHit = true;
      } else if (captchaOutcome === 'solved') {
        combinedFill?.warnings.push('CAPTCHA was auto-solved by AI — double-check it before final submit.');
      }

      // Never advance or submit past a CAPTCHA we could not handle; leave filled fields ready for user verification
      if (captchaHit) {
        break;
      }

      const nextTrigger = await sendToTab<{ triggered: boolean; atFinalReview?: boolean }>(tab.id, {
        type: 'TRIGGER_NEXT_STEP',
        platform: inspectRes?.platform ?? platform,
      }).catch(() => ({ triggered: false, atFinalReview: false }));

      if (!nextTrigger?.triggered) {
        if (nextTrigger?.atFinalReview && combinedFill) {
          combinedFill.warnings.push('Reached Final Review in open tab — verify & click Submit.');
        }
        break;
      }

      let advanced = false;
      let atFinalReview = false;
      const deadline = Date.now() + 6500;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 250));
        const info = await chrome.tabs.get(tab.id).catch(() => null);
        if (info?.status === 'loading') {
          await waitForTabComplete(tab.id, 12000);
        }
        const afterStatus = await sendToTab<{
          ready: boolean;
          stepSignature: string;
          atFinalReview?: boolean;
        }>(tab.id, {
          type: 'GET_FORM_STATUS',
          platform: inspectRes?.platform ?? platform,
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
      }

      if (atFinalReview) {
        combinedFill?.warnings.push('Reached Final Review in open tab — verify & click Submit.');
        break;
      }
      if (!advanced) break;
    }

    const finalTabInfo = await chrome.tabs.get(tab.id).catch(() => null);
    const mergedWarnings = Array.from(
      new Set([...(prepared.warnings ?? []), ...(combinedFill?.warnings ?? [])]),
    );
    const uniqueMissing = Array.from(new Set(combinedFill?.missingFields ?? []));
    const filledCount = combinedFill?.filledCount ?? 0;
    const totalFields = combinedFill?.totalFields ?? 0;

    let finalStatus: 'FILLED' | 'NEEDS_USER' | 'APPLIED' | 'FAILED' = 'NEEDS_USER';
    let errorMsg: string | null = null;

    if (captchaHit) {
      finalStatus = 'NEEDS_USER';
      errorMsg =
        filledCount > 0
          ? `Filled ${filledCount}/${totalFields} fields & resume — solve CAPTCHA and click Submit manually in the open tab.`
          : 'CAPTCHA detected — verify manually in the open tab.';
    } else if (filledCount > 0) {
      if (
        automationMode === 'RESTRICTED_AUTOMATION' &&
        latestSupportsAutoSubmit &&
        uniqueMissing.length === 0
      ) {
        const sub = await sendToTab<{ submission?: { submitted?: boolean } }>(tab.id, {
          type: 'SUBMIT_PAGE',
          mode: automationMode,
          explicitUserApproval: true,
        }).catch(() => null);
        finalStatus = sub?.submission?.submitted ? 'APPLIED' : 'FILLED';
      } else {
        finalStatus = uniqueMissing.length > 0 ? 'NEEDS_USER' : 'FILLED';
      }
    } else {
      finalStatus = 'NEEDS_USER';
      errorMsg = 'No active form detected automatically — click Apply in the open tab.';
    }

    await extensionApi(`/auto-apply/queue/${item.id}/result`, {
      method: 'PATCH',
      body: JSON.stringify({
        status: finalStatus,
        filledCount,
        totalFields,
        missingFields: uniqueMissing,
        warnings: mergedWarnings,
        tabUrl: finalTabInfo?.url || targetUrl,
        errorMessage: errorMsg,
        tailoredResumeId: prepared.resume?.kind === 'TAILORED' ? prepared.resume.id : null,
        usedNormalFallback: prepared.usedNormalFallback,
        upgradeSuggested: prepared.upgradeSuggested,
      }),
    }).catch(() => undefined);

    batchState.results.push({
      itemId: item.id,
      jobTitle: item.job?.title ?? 'Job',
      companyName: item.job?.companyName ?? 'Company',
      status: finalStatus,
      message: errorMsg || `${filledCount}/${totalFields} fields filled`,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Autofill error in tab';
    const tabInfo = await chrome.tabs.get(tab.id).catch(() => null);
    await extensionApi(`/auto-apply/queue/${item.id}/result`, {
      method: 'PATCH',
      body: JSON.stringify({
        status: 'FAILED',
        filledCount: 0,
        totalFields: 0,
        tabUrl: tabInfo?.url || targetUrl,
        errorMessage: message,
        warnings: prepared.warnings,
        usedNormalFallback: prepared.usedNormalFallback,
        upgradeSuggested: prepared.upgradeSuggested,
      }),
    }).catch(() => undefined);
    batchState.results.push({
      itemId: item.id,
      jobTitle: item.job?.title ?? 'Job',
      companyName: item.job?.companyName ?? 'Company',
      status: 'FAILED',
      message,
    });
  }
}

async function runBatchApply(payload: {
  itemIds?: string[];
  fallbackToNormal?: boolean;
  openTabsInBackground?: boolean;
}) {
  if (batchState.running) return batchState;

  const queueRes = await extensionApi<{ items: AutoApplyQueueItemDto[] }>('/auto-apply/queue');
  const wantedIds = payload.itemIds?.length ? new Set(payload.itemIds) : null;
  const targets = queueRes.items.filter(
    (i) => i.status === 'QUEUED' && (!wantedIds || wantedIds.has(i.id)),
  );

  batchState = {
    running: true,
    stopRequested: false,
    total: targets.length,
    completed: 0,
    currentIndex: 0,
    currentItemId: null,
    currentJobLabel: null,
    currentStep: targets.length ? 'Starting batch…' : 'No queued jobs to run',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    results: [],
    lastError: null,
  };
  await persistAndBroadcastBatch();

  void (async () => {
    try {
      const me = await extensionApi<UserSummary & { settings?: UserSettingsDto }>('/auth/me').catch(
        () => null,
      );
      const automationMode: AutomationMode = me?.settings?.automationMode ?? 'APPROVAL';

      for (let idx = 0; idx < targets.length; idx++) {
        if (batchState.stopRequested) break;
        batchState.currentIndex = idx;
        await processSingleQueueItem(
          targets[idx],
          {
            fallbackToNormal: payload.fallbackToNormal ?? true,
            openTabsInBackground: payload.openTabsInBackground ?? true,
          },
          automationMode,
        );
        batchState.completed = idx + 1;
        await persistAndBroadcastBatch();
        if (!batchState.stopRequested && idx < targets.length - 1) {
          await new Promise((r) => setTimeout(r, 700));
        }
      }
    } catch (err) {
      batchState.lastError = err instanceof Error ? err.message : 'Batch error';
    } finally {
      batchState.running = false;
      batchState.currentStep = batchState.stopRequested ? 'Stopped by user' : 'Completed';
      batchState.finishedAt = new Date().toISOString();
      await persistAndBroadcastBatch();
    }
  })();

  return batchState;
}

chrome.runtime.onInstalled.addListener(() => {
  console.log('ApplyJobs Extension installed');
});

/** The web app is trusted but its input is still validated: only known job types and a sane experience number. */
function sanitizeJobFilter(raw: unknown): DiscoveryRequest['jobFilter'] {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as { types?: unknown; experience?: unknown };
  const allowed = ['INTERNSHIP', 'FRESHER', 'FULL_TIME'] as const;
  const types = Array.isArray(r.types) ? allowed.filter((t) => (r.types as unknown[]).includes(t)) : [];
  const exp = typeof r.experience === 'number' && Number.isFinite(r.experience) && r.experience >= 0 && r.experience <= 40 ? r.experience : null;
  return { types: [...types], experience: exp };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'PING' || message?.type === 'BRIDGE_PING') {
    sendResponse({ ok: true, version: chrome.runtime.getManifest().version });
    return false;
  }

  if (message?.type === 'BRIDGE_SYNC_AUTH_TOKENS') {
    const accessToken = message.payload?.accessToken;
    const refreshToken = message.payload?.refreshToken;
    if (typeof accessToken === 'string' && typeof refreshToken === 'string') {
      saveTokens(accessToken, refreshToken)
        .then(() => sendResponse({ ok: true }))
        .catch((err) =>
          sendResponse({ error: err instanceof Error ? err.message : 'Token sync failed' }),
        );
      return true;
    }
    sendResponse({ error: 'Invalid auth tokens' });
    return false;
  }

  if (message?.type === 'BRIDGE_GET_BATCH_STATUS') {
    sendResponse(batchState);
    return false;
  }

  if (message?.type === 'BRIDGE_GET_DISCOVERY_PLATFORMS') {
    sendResponse({
      platforms: DISCOVERY_PLATFORMS.map(({ id, name, category }) => ({ id, name, category })),
    });
    return false;
  }

  if (message?.type === 'BRIDGE_START_DISCOVERY') {
    const p = (message.payload ?? {}) as Partial<DiscoveryRequest>;
    const request: DiscoveryRequest = {
      query: String(p.query ?? ''),
      location: p.location ? String(p.location) : undefined,
      platformIds: Array.isArray(p.platformIds) ? p.platformIds.map(String).slice(0, 30) : [],
      customUrls: Array.isArray(p.customUrls) ? p.customUrls.map(String).slice(0, 10) : [],
      jobFilter: sanitizeJobFilter(p.jobFilter),
    };
    // Runs in the background; the web app polls BRIDGE_GET_DISCOVERY for progress.
    runDiscovery(request, (tabId) => waitForTabComplete(tabId, 20000)).catch(() => undefined);
    // Respond once the run has registered so the first poll already sees "running".
    setTimeout(() => {
      getDiscoveryState().then((s) => sendResponse(s.status), () => sendResponse({ error: 'Could not start discovery' }));
    }, 150);
    return true;
  }

  if (message?.type === 'BRIDGE_GET_DISCOVERY') {
    getDiscoveryState().then(sendResponse, () => sendResponse({ error: 'Could not read discovery data' }));
    return true;
  }

  if (message?.type === 'BRIDGE_STOP_DISCOVERY') {
    stopDiscovery().then(sendResponse, () => sendResponse({ error: 'Could not stop discovery' }));
    return true;
  }

  if (message?.type === 'BRIDGE_CLEAR_DISCOVERY') {
    clearDiscovery().then(() => sendResponse({ ok: true }), () => sendResponse({ error: 'Could not clear discovery data' }));
    return true;
  }

  if (message?.type === 'BRIDGE_STOP_BATCH_APPLY') {
    batchState.stopRequested = true;
    void persistAndBroadcastBatch();
    sendResponse(batchState);
    return false;
  }

  if (message?.type === 'BRIDGE_START_BATCH_APPLY') {
    runBatchApply(message.payload || {})
      .then((status) => sendResponse(status))
      .catch((err) =>
        sendResponse({
          error: err instanceof Error ? err.message : 'Could not start batch autofill',
        }),
      );
    return true;
  }

  if (message?.type === 'QUICK_MATCH') {
    extensionApi<unknown>('/career/quick-match', {
      method: 'POST',
      body: JSON.stringify({
        title: String(message.job?.title ?? '').slice(0, 200),
        company: String(message.job?.company ?? '').slice(0, 200),
        description: String(message.job?.description ?? '').slice(0, 30000),
        location: message.job?.location ? String(message.job.location).slice(0, 200) : undefined,
      }),
    })
      .then((data) => sendResponse({ ok: true, data }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message?.type === 'AI_SELECT_OPTION') {
    extensionApi<{ selectedOption: string | null }>('/ai/select-option', {
      method: 'POST',
      body: JSON.stringify({
        profileId: message.profileId,
        label: message.label,
        desiredValue: message.desiredValue,
        options: message.options,
      }),
    })
      .then((res) => sendResponse({ selectedOption: res.selectedOption }))
      .catch(() => sendResponse({ selectedOption: null }));
    return true;
  }

  return false;
});
