import { detectATSAdapter, detectATSAdapterSync, getAdapterByPlatform } from '@applypilot/ats-adapters';
import { readOpenChat } from './linkedin-chat';
import { composeLinkedInMessage, sendLinkedInMessage } from './linkedin-compose';
import { extractOutreachContext } from './outreach-extract';
import type {
  ATSPlatform,
  AutofillDocumentFile,
  AutomationMode,
  CandidateProfileDto,
  ResumeDto,
} from '@applypilot/shared-types';

export type ContentRequest =
  | { type: 'GET_FORM_STATUS'; platform?: ATSPlatform }
  | { type: 'PAGE_STATE'; platform?: ATSPlatform }
  | { type: 'TRIGGER_APPLY'; platform?: ATSPlatform }
  | { type: 'TRIGGER_NEXT_STEP'; platform?: ATSPlatform }
  | { type: 'INSPECT_PAGE'; inspectOptions?: boolean; prepare?: boolean }
  | { type: 'EXTRACT_OUTREACH_CONTEXT' }
  | { type: 'READ_LINKEDIN_CHAT'; readMessages: boolean }
  | { type: 'GET_SELECTION' }
  | { type: 'LINKEDIN_COMPOSE'; text: string }
  | { type: 'LINKEDIN_SEND' }
  | {
      type: 'AUTOFILL_PAGE';
      profile: CandidateProfileDto;
      resume: ResumeDto | null;
      coverLetter?: AutofillDocumentFile | null;
      answers: Record<string, string>;
      /** First pass: use saved data and the given answers only, never ask the server to pick an option. */
      savedOnly?: boolean;
    }
  | { type: 'ADVANCE_STEP' }
  | { type: 'VALIDATE_PAGE' }
  | {
      type: 'SUBMIT_PAGE';
      mode: AutomationMode;
      explicitUserApproval: boolean;
    };

type MessageHandler = (
  message: ContentRequest,
  sendResponse: (response?: unknown) => void,
) => Promise<void>;

function extractApplicationDeadlineFromDoc(doc: Document): string | undefined {
  try {
    const ldScripts = Array.from(doc.querySelectorAll('script[type="application/ld+json"]'));
    for (const s of ldScripts) {
      const raw = s.textContent?.trim();
      if (!raw || !raw.includes('validThrough')) continue;
      const match = raw.match(/"validThrough"\s*:\s*"([^"]+)"/i);
      if (match?.[1]) return match[1].trim();
    }
  } catch {
    // ignore JSON-LD errors
  }

  const bodyText = (doc.body?.innerText || '').slice(0, 25000);
  const rx =
    /(?:apply\s*by|last\s*date(?:\s*to\s*apply)?|application\s*deadline|deadline|closes?\s*on|closing\s*date|valid\s*(?:through|until|till)|accepting\s*applications\s*until)\s*[:\-–]?\s*([0-9]{1,2}\s+[A-Za-z]{3,9}'?\s*,?\s*'?\d{2,4}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{2,4}|\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4})/i;
  const hit = bodyText.match(rx);
  return hit?.[1]?.trim();
}

declare global {
  interface Window {
    __applypilotContentLoaded?: boolean;
    __applypilotMessageHandler?: MessageHandler;
  }
}

window.__applypilotMessageHandler = async (message, sendResponse) => {
  let responded = false;
  const safeRespond = (payload: unknown) => {
    if (responded) return;
    responded = true;
    window.removeEventListener('beforeunload', onUnload);
    window.removeEventListener('pagehide', onUnload);
    clearTimeout(safetyTimer);
    try {
      sendResponse(payload);
    } catch {
      // Port already closed
    }
  };
  const onUnload = () => safeRespond({ navigated: true });
  // Filling can ask the server about many dropdowns one after another, so it gets longer than a plain read.
  const safetyTimer = setTimeout(
    () => safeRespond({ error: 'Content handler timed out' }),
    message.type === 'AUTOFILL_PAGE' ? 110_000 : 38_000,
  );
  window.addEventListener('beforeunload', onUnload, { once: true });
  window.addEventListener('pagehide', onUnload, { once: true });

  try {
    if (message.type === 'EXTRACT_OUTREACH_CONTEXT') {
      safeRespond({ context: extractOutreachContext(document, window.location) });
      return;
    }

    if (message.type === 'READ_LINKEDIN_CHAT') {
      safeRespond({ chat: readOpenChat(document, message.readMessages === true) });
      return;
    }
    if (message.type === 'GET_SELECTION') {
      safeRespond({ text: (window.getSelection()?.toString() || '').trim().slice(0, 6000) });
      return;
    }
    if (message.type === 'LINKEDIN_COMPOSE') {
      safeRespond({ result: await composeLinkedInMessage(document, message.text) });
      return;
    }
    if (message.type === 'LINKEDIN_SEND') {
      safeRespond({ result: await sendLinkedInMessage(document) });
      return;
    }

    const url = window.location.href;
    const adapter = await detectATSAdapter(url, document);

    if (message.type === 'INSPECT_PAGE') {
      if (!adapter) {
        safeRespond({
          supported: false,
          platform: 'UNKNOWN',
          url,
        });
        return;
      }
      if (message.prepare || message.inspectOptions) {
        await adapter.prepareForm?.(document);
      }
      const [jobDetails, formSchema] = await Promise.all([
        adapter.extractJobDetails(url, document),
        adapter.detectForm(document, Boolean(message.inspectOptions)),
      ]);
      const detectedDeadline =
        jobDetails.expiresAt ?? extractApplicationDeadlineFromDoc(document);
      safeRespond({
        supported: true,
        platform: adapter.platform,
        displayName: adapter.displayName,
        supportsAutoSubmit: adapter.supportsAutoSubmit,
        jobDetails: {
          ...jobDetails,
          atsPlatform: adapter.platform,
          ...(detectedDeadline ? { expiresAt: detectedDeadline } : {}),
        },
        formSchema,
      });
      return;
    }

    if (!adapter) {
      safeRespond({ error: 'Unsupported ATS platform on current page' });
      return;
    }

    if (message.type === 'AUTOFILL_PAGE') {
      const resolveOption = async (
        label: string,
        targetValue: string,
        options: string[],
      ): Promise<string | null> => {
        try {
          const resp = (await chrome.runtime.sendMessage({
            type: 'AI_SELECT_OPTION',
            profileId: message.profile.id,
            resumeId: message.resume?.id,
            label,
            desiredValue: targetValue,
            options,
          })) as { selectedOption?: string | null };
          return resp?.selectedOption ?? null;
        } catch {
          return null;
        }
      };

      const fillResult = await adapter.fillApplication(
        message.profile,
        message.resume,
        message.answers,
        document,
        message.savedOnly ? undefined : resolveOption,
        { coverLetter: message.coverLetter ?? null },
      );
      safeRespond({ fillResult });
      return;
    }

    if (message.type === 'ADVANCE_STEP') {
      const stepResult = (await adapter.advanceToNextStep?.(document)) ?? { advanced: false };
      safeRespond({ stepResult });
      return;
    }

    if (message.type === 'VALIDATE_PAGE') {
      const validation = await adapter.validateForm(document);
      safeRespond({ validation });
      return;
    }

    if (message.type === 'SUBMIT_PAGE') {
      const submission = await adapter.submitApplication(
        message.mode,
        message.explicitUserApproval,
        document,
      );
      safeRespond({ submission });
    }
  } catch (err) {
    safeRespond({ error: err instanceof Error ? err.message : String(err) });
  }
};

function resolveSyncAdapter(url: string, explicitPlatform?: ATSPlatform) {
  if (explicitPlatform) {
    const found = getAdapterByPlatform(explicitPlatform);
    if (found) return found;
  }
  return detectATSAdapterSync(url, document);
}

/**
 * How long the page has been still. The observer only runs while the extension is asking (it stops itself a few
 * seconds after the last question), so an ordinary page view carries no observer at all.
 */
const stillness = (() => {
  let lastChange = 0;
  let lastAsked = 0;
  let timer: number | undefined;
  const observer = new MutationObserver(() => {
    lastChange = performance.now();
  });
  const stopWhenIdle = () => {
    const left = lastAsked + 5000 - performance.now();
    if (left > 0) {
      timer = window.setTimeout(stopWhenIdle, left);
      return;
    }
    timer = undefined;
    observer.disconnect();
  };
  return (): number => {
    lastAsked = performance.now();
    if (timer === undefined) {
      lastChange = lastAsked;
      observer.observe(document, { childList: true, subtree: true });
      timer = window.setTimeout(stopWhenIdle, 5000);
    }
    return lastAsked - lastChange;
  };
})();

/**
 * Fields that were on screen when "Next" was pressed. While all of them are still there the page has only relabelled
 * the current step ("Saving…"), so filling or pressing "Next" again now would hit the wrong step.
 */
let fieldsBeforeNext: Element[] = [];
const isOnScreen = (el: Element) => el.isConnected && el.getClientRects().length > 0;
const rememberFields = () => {
  fieldsBeforeNext = Array.from(document.querySelectorAll('input, textarea, select')).filter(isOnScreen);
};

function isPageBusy(): boolean {
  return Array.from(document.querySelectorAll('[aria-busy="true"]')).some(isOnScreen);
}

if (!window.__applypilotContentLoaded) {
  window.__applypilotContentLoaded = true;
  chrome.runtime.onMessage.addListener((message: ContentRequest, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || sender.tab) {
      return false;
    }
    // Ignore tiny third-party/reCAPTCHA iframes when top frame is handling the page
    if (window !== window.top && !/greenhouse|lever|ashby|icims|workable/i.test(window.location.href)) {
      return false;
    }

    // Synchronous instant actions — return false so Chrome never holds an IPC channel across clicks/navigations
    if (message.type === 'GET_FORM_STATUS') {
      const adapter = resolveSyncAdapter(window.location.href, message.platform);
      sendResponse(adapter?.getFormStatus?.(document) ?? { ready: false, stepSignature: 'none' });
      return false;
    }
    if (message.type === 'PAGE_STATE') {
      const adapter = resolveSyncAdapter(window.location.href, message.platform);
      sendResponse({
        status: adapter?.getFormStatus?.(document) ?? { ready: false, stepSignature: 'none' },
        quietMs: stillness(),
        loaded: document.readyState === 'complete',
        busy: isPageBusy(),
        sameFields: fieldsBeforeNext.length > 0 && fieldsBeforeNext.every(isOnScreen),
      });
      return false;
    }
    if (message.type === 'TRIGGER_APPLY') {
      const adapter = resolveSyncAdapter(window.location.href, message.platform);
      sendResponse(adapter?.triggerApply?.(document) ?? { triggered: false });
      return false;
    }
    if (message.type === 'TRIGGER_NEXT_STEP') {
      rememberFields();
      const adapter = resolveSyncAdapter(window.location.href, message.platform);
      sendResponse(adapter?.triggerNextStep?.(document) ?? { triggered: false });
      return false;
    }

    void window.__applypilotMessageHandler?.(message, sendResponse);
    return true;
  });
}
