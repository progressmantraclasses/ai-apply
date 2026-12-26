import type {
  ATSPlatform,
  AutoApplyQueueItemDto,
  AutofillDocumentFile,
  AutomationMode,
  CandidateProfileDto,
  FillResult,
  FormSchema,
  JobDetails,
  ResumeDto,
  UserSettingsDto,
  UserSummary,
} from '@applypilot/shared-types';
import { extensionApi, extensionFetchRaw, getTokens, saveTokens, tokenUserId } from '../lib/api';
import { tryUploadGoogleFormFiles } from '../lib/google-forms-upload';
import {
  delay,
  injectContentScript,
  keepWorkerAlive,
  openApplicationForm,
  readyWithin,
  waitForContentReady,
  waitForNextStep,
  waitForTabLoad,
  withTimeout,
} from '../lib/wait';
import {
  DISCOVERY_PLATFORMS,
  type DiscoveryRequest,
  clearDiscovery,
  getDiscoveryState,
  runDiscovery,
  stopDiscovery,
} from './discovery';

const WEB_URL = (process.env.VITE_WEB_URL || 'http://localhost:3000').replace(/\/+$/, '');
const EXTRA_WEB_URLS = (process.env.VITE_WEB_URLS || '')
  .split(',')
  .map((u) => u.trim())
  .filter(Boolean);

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

function isSafeExternalJobUrl(raw?: string | null): boolean {
  if (!raw) return false;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && (process.env.NODE_ENV === 'production' || u.protocol !== 'http:')) {
      return false;
    }
    const host = u.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^127\.|^10\.|^192\.168\.|^169\.254\.|^0\.|^172\.(1[6-9]|2\d|3[0-1])\.|^\[::1\]$|^\[fc|^\[fd|^\[fe80:/i.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function getAllowedWebOrigins(): Set<string> {
  const origins = new Set<string>();
  const rawList = [
    WEB_URL,
    ...EXTRA_WEB_URLS,
    ...(process.env.NODE_ENV === 'production' ? [] : ['http://localhost:3000', 'http://127.0.0.1:3000']),
  ];
  for (const raw of rawList) {
    try {
      const u = new URL(raw);
      if (process.env.NODE_ENV === 'production' && u.protocol !== 'https:') continue;
      if (u.protocol === 'https:' || u.protocol === 'http:') {
        origins.add(u.origin);
      }
    } catch {
      // ignore invalid origin
    }
  }
  return origins;
}

function getWebUrlPatterns(): string[] {
  return Array.from(getAllowedWebOrigins()).map((origin) => `${origin}/*`);
}

function isLikelyJwt(val: unknown): val is string {
  return (
    typeof val === 'string' &&
    val.length >= 20 &&
    val.length <= 4096 &&
    /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(val)
  );
}

function isLikelyRefreshToken(val: unknown): val is string {
  return typeof val === 'string' && val.length >= 20 && val.length <= 512 && /^[A-Za-z0-9._-]+$/.test(val);
}

async function tryPullWebSession(): Promise<{ synced: boolean }> {
  const allowedOrigins = getAllowedWebOrigins();
  const webPatterns = Array.from(allowedOrigins).map((o) => `${o}/*`);
  if (webPatterns.length === 0) return { synced: false };
  const webTabs = await chrome.tabs.query({ url: webPatterns }).catch(() => []);
  const sorted = [...webTabs].sort((a, b) => Number(b.active) - Number(a.active));

  for (const tab of sorted) {
    if (!tab.id || !tab.url || tab.discarded) continue;
    let tabOrigin = '';
    try {
      tabOrigin = new URL(tab.url).origin;
    } catch {
      continue;
    }
    if (!allowedOrigins.has(tabOrigin)) continue;

    // A frozen tab never answers: do not let it hold up the sign-in screen.
    const msgTokens = (await withTimeout(
      chrome.tabs.sendMessage(tab.id, { type: 'PULL_WEB_TOKENS' }),
      1000,
      'Web tab did not answer',
    ).catch(() => null)) as { accessToken?: string | null; refreshToken?: string | null } | null | undefined;

    let accessToken = msgTokens?.accessToken ?? null;
    let refreshToken = msgTokens?.refreshToken ?? null;

    if (!accessToken || !refreshToken) {
      const injected = await withTimeout(
        chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: (expectedOrigin: string) => {
            try {
              if (window.location.origin !== expectedOrigin) return null;
              return {
                accessToken: localStorage.getItem('applypilot_access_token'),
                refreshToken: localStorage.getItem('applypilot_refresh_token'),
              };
            } catch {
              return null;
            }
          },
          args: [tabOrigin],
        }),
        1500,
        'Web tab did not answer',
      ).catch(() => null);
      const res = injected?.[0]?.result as { accessToken?: string | null; refreshToken?: string | null } | undefined;
      accessToken = res?.accessToken ?? null;
      refreshToken = res?.refreshToken ?? null;
    }

    if (isLikelyJwt(accessToken) && isLikelyRefreshToken(refreshToken)) {
      await saveTokens(accessToken, refreshToken);
      return { synced: true };
    }
  }
  return { synced: false };
}

/** The live batch, or the last saved one after a service-worker restart (which ended any run in progress). */
async function currentBatchState(): Promise<BatchState> {
  if (batchState.startedAt) return batchState;
  const stored = await chrome.storage.local.get('applypilotBatchState').catch(() => null);
  const saved = stored?.applypilotBatchState as BatchState | undefined;
  return saved ? { ...saved, running: false } : batchState;
}

async function persistAndBroadcastBatch() {
  await chrome.storage.local.set({ applypilotBatchState: batchState }).catch(() => undefined);
  const allowedOrigins = getAllowedWebOrigins();
  const webPatterns = Array.from(allowedOrigins).map((o) => `${o}/*`);
  if (webPatterns.length === 0) return;
  const webTabs = await chrome.tabs
    .query({ url: webPatterns })
    .catch(() => []);
  for (const t of webTabs) {
    if (!t.id || !t.url) continue;
    try {
      if (!allowedOrigins.has(new URL(t.url).origin)) continue;
    } catch {
      continue;
    }
    chrome.tabs.sendMessage(t.id, { type: 'BATCH_PROGRESS', status: batchState }).catch(() => undefined);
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
    const res = await extensionFetchRaw(`/resumes/${encodeURIComponent(resume.id)}/file`);
    if (res.ok) {
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('pdf') && !ct.includes('wordprocessingml') && !ct.includes('octet-stream')) {
        return resume;
      }
      const len = Number(res.headers.get('content-length') || 0);
      if (len > 10 * 1024 * 1024) return resume;
      const buf = await res.arrayBuffer();
      if (buf.byteLength > 10 * 1024 * 1024) return resume;
      return { ...resume, fileBase64: arrayBufferToBase64(buf) };
    }
  } catch {
    // Graceful fallback cleanly
  }
  return resume;
}

async function fetchCoverLetterPayload(jobId?: string | null): Promise<AutofillDocumentFile | null> {
  if (!jobId) return null;
  try {
    const letters = await extensionApi<Array<{ id: string; companyName?: string }>>(
      `/cover-letters?jobId=${encodeURIComponent(jobId)}`,
    );
    const latest = Array.isArray(letters) ? letters[0] : null;
    if (!latest?.id) return null;
    const res = await extensionFetchRaw(`/cover-letters/${encodeURIComponent(latest.id)}/export?format=pdf`);
    if (!res.ok) return null;
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('pdf') && !ct.includes('octet-stream')) return null;
    const len = Number(res.headers.get('content-length') || 0);
    if (len > 10 * 1024 * 1024) return null;
    const buf = await res.arrayBuffer();
    if (buf.byteLength === 0 || buf.byteLength > 10 * 1024 * 1024) return null;
    const safeCo =
      (latest.companyName || 'job').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'job';
    return {
      fileName: `Cover_Letter_${safeCo}.pdf`,
      fileType: 'pdf',
      fileBase64: arrayBufferToBase64(buf),
    };
  } catch {
    return null;
  }
}

async function sendToTab<T>(tabId: number, payload: unknown, timeoutMs = 45000): Promise<T> {
  const callOnce = () =>
    withTimeout(
      chrome.tabs.sendMessage(tabId, payload, { frameId: 0 }) as Promise<T>,
      timeoutMs,
      'Tab response timed out',
    );

  try {
    return await callOnce();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/receiving end does not exist|could not establish connection|message port closed/i.test(msg)) {
      await injectContentScript(tabId);
      return await callOnce();
    }
    throw err;
  }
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
      message: prepared.warnings?.[0] || 'Daily tailored resume limit reached. See the plans, or allow your normal resume as a fallback.',
    });
    return;
  }

  if (prepared.isInternalPortalJob) {
    batchState.currentStep = 'Applying directly on JobSpirit Portal…';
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
            ? 'Applied directly on JobSpirit'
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
  if (!targetUrl || !isSafeExternalJobUrl(targetUrl)) {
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

  // The file downloads while the page opens; it is only needed once the form is ready to fill.
  const resumePayloadPromise = fetchResumePayload(prepared.resume);
  const coverLetterPromise = fetchCoverLetterPayload(item.jobId);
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
    const tabId = tab.id;
    await waitForContentReady(tabId);

    const platform = (item.job?.atsPlatform as ATSPlatform | undefined) ?? undefined;
    const openState = await openApplicationForm(tabId, {
      platform,
      freshTab: true,
      trigger: () =>
        sendToTab<{ triggered: boolean; error?: string }>(tabId, { type: 'TRIGGER_APPLY', platform }).catch(() => null),
    });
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
          !/captcha/i.test(`${f.label} ${f.name || ''} ${f.id || ''}`) &&
          (!f.semanticKey ||
            (f.options && f.options.length > 0) ||
            /^(preferredLocations|location|city|state|highestDegree|educationDegree|educationFieldOfStudy|educationSchool|graduationDate|currentCompany|currentDesignation|skills|experienceYears|headline|defaultSource)$/.test(
              f.semanticKey,
            )),
      );

      if (targetFields.length > 0) {
        batchState.currentStep = `Step ${step}: filling saved details, AI answering ${targetFields.length} fields…`;
        await persistAndBroadcastBatch();
        // Saved details go in at once, while the AI works on the rest. The full pass below keeps what is already
        // filled and is the one that counts, so a problem here is not reported separately.
        const savedPass = (async () =>
          sendToTab(tabId, {
            type: 'AUTOFILL_PAGE',
            profile: prepared.profile,
            resume: await readyWithin(resumePayloadPromise, 150),
            coverLetter: await readyWithin(coverLetterPromise, 150),
            answers: {},
            savedOnly: true,
          }, 120_000))().catch(() => undefined);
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
        await savedPass; // two passes must never type into the page at the same time
      }

      batchState.currentStep = `Step ${step}: autofilling fields & attaching resume…`;
      await persistAndBroadcastBatch();

      const fillResp = await sendToTab<{ fillResult?: FillResult; error?: string }>(tab.id, {
        type: 'AUTOFILL_PAGE',
        profile: prepared.profile,
        resume: await resumePayloadPromise,
        coverLetter: await coverLetterPromise,
        answers: rollingAnswers,
      }, 120_000).catch((e) => ({ error: e instanceof Error ? e.message : 'Autofill failed' }) as { fillResult?: FillResult; error?: string });

      if (fillResp?.error && step === 1) {
        throw new Error(fillResp.error);
      }

      if (fillResp?.fillResult) {
        let stepFill = fillResp.fillResult;
        if (stepFill.platform === 'GOOGLE_FORMS') {
          const resPayload = await resumePayloadPromise;
          const clPayload = await coverLetterPromise;
          stepFill = await tryUploadGoogleFormFiles(tab.id, stepFill, {
            resume: resPayload?.fileBase64
              ? { fileName: resPayload.fileName, fileType: resPayload.fileType, fileBase64: resPayload.fileBase64 }
              : null,
            coverLetter: clPayload,
            onStatus: (msg) => {
              batchState.currentStep = msg;
              void persistAndBroadcastBatch();
            },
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
      }

      // Never advance or submit past a CAPTCHA; leave filled fields ready for manual verification.
      if (captchaHit) {
        break;
      }

      // Read after filling: an answer can reveal more fields, which must not look like a new step.
      const beforeStatus = await sendToTab<{ stepSignature: string; atFinalReview?: boolean }>(tab.id, {
        type: 'GET_FORM_STATUS',
        platform: inspectRes?.platform ?? platform,
      }).catch(() => ({ stepSignature: 'unknown' }));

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

      const { advanced, atFinalReview } = await waitForNextStep(tabId, {
        platform: inspectRes?.platform ?? platform,
        previousSignature: beforeStatus?.stepSignature,
      });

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

    const missingDataLabels = new Set(
      (combinedFill?.details ?? [])
        .filter((d) => d.status === 'MISSING_DATA')
        .map((d) => d.label),
    );
    const hardMissing = uniqueMissing.filter((lbl) => missingDataLabels.has(lbl));
    const hasBlockingUpload = Boolean(
      combinedFill?.details.some((d) => {
        if (d.status === 'FILLED') return false;
        const reason = d.reason || '';
        if (/resume already uploaded above|not a resume or cover letter field/i.test(reason)) return false;
        const isUploadIssue = /drive picker|add file|attach manually|scripted upload|no resume|no cover letter/i.test(reason);
        return isUploadIssue && (d.status === 'MISSING_DATA' || missingDataLabels.has(d.label) || uniqueMissing.includes(d.label));
      }),
    );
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
        hardMissing.length === 0 &&
        !hasBlockingUpload
      ) {
        const sub = await sendToTab<{ submission?: { submitted?: boolean } }>(tab.id, {
          type: 'SUBMIT_PAGE',
          mode: automationMode,
          explicitUserApproval: true,
        }).catch(() => null);
        finalStatus = sub?.submission?.submitted ? 'APPLIED' : 'FILLED';
      } else {
        finalStatus = hardMissing.length > 0 || hasBlockingUpload ? 'NEEDS_USER' : 'FILLED';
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

  void keepWorkerAlive(async () => {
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
          await delay(700); // deliberate pause between two employers' sites, not a readiness wait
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
  });

  return batchState;
}

const QUICK_MATCH_TTL_MS = 5 * 60_000;
const quickMatches = new Map<string, { at: number; result: Promise<unknown> }>();

/** Scores one job for the page badge. Going back and forth between the same jobs does not ask the server again. */
async function quickMatch(body: string): Promise<unknown> {
  const { accessToken } = await getTokens();
  if (!accessToken) return null;
  const key = `${tokenUserId(accessToken)}|${body}`;
  const known = quickMatches.get(key);
  if (known && Date.now() - known.at < QUICK_MATCH_TTL_MS) return known.result;

  const result = extensionApi<unknown>('/career/quick-match', { method: 'POST', body });
  quickMatches.delete(key);
  quickMatches.set(key, { at: Date.now(), result });
  result.catch(() => quickMatches.delete(key));
  if (quickMatches.size > 40) quickMatches.delete(quickMatches.keys().next().value as string);
  return result;
}

// Another account (or nobody) is signed in now: stop work running for the previous one and forget what it left in memory.
chrome.storage.onChanged.addListener((changes, area) => {
  const token = changes.accessToken;
  if (area !== 'local' || !token || tokenUserId(token.newValue) === tokenUserId(token.oldValue)) return;
  quickMatches.clear();
  if (!token.oldValue) return;
  if (batchState.running) batchState.stopRequested = true;
  else batchState = { ...batchState, startedAt: null, finishedAt: null, currentStep: null, currentJobLabel: null, results: [] };
  void getDiscoveryState().then(async ({ status }) => {
    if (status.running) await stopDiscovery();
    else await clearDiscovery();
  });
});

function enableSidePanelByDefault() {
  chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => undefined);
}

enableSidePanelByDefault();
chrome.runtime.onInstalled.addListener(enableSidePanelByDefault);
chrome.runtime.onStartup?.addListener(enableSidePanelByDefault);

/** The web app is trusted but its input is still validated: only known job types and a sane experience number. */
function sanitizeJobFilter(raw: unknown): DiscoveryRequest['jobFilter'] {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as { types?: unknown; experience?: unknown };
  const allowed = ['INTERNSHIP', 'FRESHER', 'FULL_TIME'] as const;
  const types = Array.isArray(r.types) ? allowed.filter((t) => (r.types as unknown[]).includes(t)) : [];
  const exp = typeof r.experience === 'number' && Number.isFinite(r.experience) && r.experience >= 0 && r.experience <= 40 ? r.experience : null;
  return { types: [...types], experience: exp };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) {
    return false;
  }

  const isExtensionPage = !sender.tab;
  const isTrustedWebBridge = (() => {
    if (!sender.tab || sender.frameId !== 0) return false;
    const rawUrl = sender.url || sender.tab.url || '';
    try {
      return getAllowedWebOrigins().has(new URL(rawUrl).origin);
    } catch {
      return false;
    }
  })();

  if (message?.type === 'PING') {
    sendResponse({ ok: true, version: chrome.runtime.getManifest().version });
    return false;
  }

  if (message?.type === 'BRIDGE_PING') {
    if (!isTrustedWebBridge && !isExtensionPage) return false;
    sendResponse({ ok: true, version: chrome.runtime.getManifest().version });
    return false;
  }

  if (message?.type === 'TRY_PULL_WEB_SESSION') {
    if (!isExtensionPage) return false;
    tryPullWebSession()
      .then((res) => sendResponse(res))
      .catch(() => sendResponse({ synced: false }));
    return true;
  }

  if (message?.type === 'BRIDGE_SYNC_AUTH_TOKENS') {
    if (!isTrustedWebBridge) return false;
    const accessToken = message.payload?.accessToken;
    const refreshToken = message.payload?.refreshToken;
    if (isLikelyJwt(accessToken) && isLikelyRefreshToken(refreshToken)) {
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
    if (!isTrustedWebBridge && !isExtensionPage) return false;
    currentBatchState().then(sendResponse);
    return true;
  }

  if (message?.type === 'BRIDGE_GET_DISCOVERY_PLATFORMS') {
    if (!isTrustedWebBridge && !isExtensionPage) return false;
    sendResponse({
      platforms: DISCOVERY_PLATFORMS.map(({ id, name, category }) => ({ id, name, category })),
    });
    return false;
  }

  if (message?.type === 'BRIDGE_START_DISCOVERY') {
    if (!isTrustedWebBridge) return false;
    const p = (message.payload ?? {}) as Partial<DiscoveryRequest>;
    const request: DiscoveryRequest = {
      query: String(p.query ?? '').slice(0, 120),
      location: p.location ? String(p.location).slice(0, 120) : undefined,
      platformIds: Array.isArray(p.platformIds) ? p.platformIds.map(String).slice(0, 30) : [],
      customUrls: Array.isArray(p.customUrls) ? p.customUrls.map(String).slice(0, 10) : [],
      jobFilter: sanitizeJobFilter(p.jobFilter),
    };
    // Runs in the background; the web app polls BRIDGE_GET_DISCOVERY for progress.
    // The run registers itself synchronously, so the status read below already says "running".
    keepWorkerAlive(() => runDiscovery(request, (tabId) => waitForTabLoad(tabId, 20000))).catch(() => undefined);
    getDiscoveryState().then((s) => sendResponse(s.status), () => sendResponse({ error: 'Could not start discovery' }));
    return true;
  }

  if (message?.type === 'BRIDGE_GET_DISCOVERY') {
    if (!isTrustedWebBridge && !isExtensionPage) return false;
    getDiscoveryState().then(sendResponse, () => sendResponse({ error: 'Could not read discovery data' }));
    return true;
  }

  if (message?.type === 'BRIDGE_STOP_DISCOVERY') {
    if (!isTrustedWebBridge) return false;
    stopDiscovery().then(sendResponse, () => sendResponse({ error: 'Could not stop discovery' }));
    return true;
  }

  if (message?.type === 'BRIDGE_CLEAR_DISCOVERY') {
    if (!isTrustedWebBridge) return false;
    clearDiscovery().then(() => sendResponse({ ok: true }), () => sendResponse({ error: 'Could not clear discovery data' }));
    return true;
  }

  if (message?.type === 'BRIDGE_STOP_BATCH_APPLY') {
    if (!isTrustedWebBridge) return false;
    if (batchState.running) {
      batchState.stopRequested = true;
      void persistAndBroadcastBatch();
    }
    // After a worker restart there is nothing to stop: report the saved run instead of overwriting it with a blank one.
    currentBatchState().then(sendResponse);
    return true;
  }

  if (message?.type === 'BRIDGE_START_BATCH_APPLY') {
    if (!isTrustedWebBridge) return false;
    const rawPayload = (message.payload && typeof message.payload === 'object' ? message.payload : {}) as {
      fallbackToNormal?: unknown;
      openTabsInBackground?: unknown;
    };
    runBatchApply({
      fallbackToNormal: rawPayload.fallbackToNormal !== false,
      openTabsInBackground: Boolean(rawPayload.openTabsInBackground),
    })
      .then((status) => sendResponse(status))
      .catch((err) =>
        sendResponse({
          error: err instanceof Error ? err.message : 'Could not start batch autofill',
        }),
      );
    return true;
  }

  if (message?.type === 'QUICK_MATCH') {
    if (!sender.tab) return false;
    quickMatch(
      JSON.stringify({
        title: String(message.job?.title ?? '').slice(0, 200),
        company: String(message.job?.company ?? '').slice(0, 200),
        description: String(message.job?.description ?? '').slice(0, 30000),
        location: message.job?.location ? String(message.job.location).slice(0, 200) : undefined,
      }),
    )
      .then((data) => sendResponse(data ? { ok: true, data } : { ok: false }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message?.type === 'AI_SELECT_OPTION') {
    if (!sender.tab) return false;
    const safeOptions = Array.isArray(message.options)
      ? message.options.map((o: unknown) => String(o ?? '').slice(0, 300)).slice(0, 200)
      : [];
    extensionApi<{ selectedOption: string | null }>('/ai/select-option', {
      method: 'POST',
      body: JSON.stringify({
        profileId: typeof message.profileId === 'string' ? message.profileId : undefined,
        resumeId: typeof message.resumeId === 'string' ? message.resumeId : undefined,
        label: String(message.label ?? '').slice(0, 400),
        desiredValue: String(message.desiredValue ?? '').slice(0, 400),
        options: safeOptions,
      }),
    })
      .then((res) => sendResponse({ selectedOption: res.selectedOption }))
      .catch(() => sendResponse({ selectedOption: null }));
    return true;
  }

  return false;
});
