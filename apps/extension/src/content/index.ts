import { detectATSAdapter, detectATSAdapterSync, getAdapterByPlatform } from '@applypilot/ats-adapters';
import type {
  ATSPlatform,
  AutomationMode,
  CandidateProfileDto,
  ResumeDto,
} from '@applypilot/shared-types';

export type ContentRequest =
  | { type: 'GET_FORM_STATUS'; platform?: ATSPlatform }
  | { type: 'TRIGGER_APPLY'; platform?: ATSPlatform }
  | { type: 'TRIGGER_NEXT_STEP'; platform?: ATSPlatform }
  | { type: 'INSPECT_PAGE'; inspectOptions?: boolean; prepare?: boolean }
  | {
      type: 'AUTOFILL_PAGE';
      profile: CandidateProfileDto;
      resume: ResumeDto | null;
      answers: Record<string, string>;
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
  const safetyTimer = setTimeout(() => safeRespond({ error: 'Content handler timed out' }), 38000);
  window.addEventListener('beforeunload', onUnload, { once: true });
  window.addEventListener('pagehide', onUnload, { once: true });

  try {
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
      safeRespond({
        supported: true,
        platform: adapter.platform,
        displayName: adapter.displayName,
        supportsAutoSubmit: adapter.supportsAutoSubmit,
        jobDetails,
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
        resolveOption,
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

if (!window.__applypilotContentLoaded) {
  window.__applypilotContentLoaded = true;
  chrome.runtime.onMessage.addListener((message: ContentRequest, _sender, sendResponse) => {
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
    if (message.type === 'TRIGGER_APPLY') {
      const adapter = resolveSyncAdapter(window.location.href, message.platform);
      sendResponse(adapter?.triggerApply?.(document) ?? { triggered: false });
      return false;
    }
    if (message.type === 'TRIGGER_NEXT_STEP') {
      const adapter = resolveSyncAdapter(window.location.href, message.platform);
      sendResponse(adapter?.triggerNextStep?.(document) ?? { triggered: false });
      return false;
    }

    void window.__applypilotMessageHandler?.(message, sendResponse);
    return true;
  });
}
