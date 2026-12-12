import { getStoredTokens } from './api';

export interface ExtensionBatchItemProgress {
  itemId: string;
  jobTitle: string;
  companyName: string;
  status: string;
  message?: string;
}

export interface ExtensionBatchStatus {
  running: boolean;
  stopRequested: boolean;
  total: number;
  completed: number;
  currentIndex: number;
  currentItemId?: string | null;
  currentJobLabel?: string | null;
  currentStep?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  results: ExtensionBatchItemProgress[];
  lastError?: string | null;
}

const WEB_SOURCE = 'APPLYPILOT_WEB';
const EXT_SOURCE = 'APPLYPILOT_EXTENSION';

function sendToExtension<T>(action: string, payload?: unknown, timeoutMs = 2000): Promise<T> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Browser window unavailable'));
  }

  const requestId = `ap_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', handler);
      reject(new Error('ApplyPilot Chrome Extension did not respond. Make sure it is installed and reloaded.'));
    }, timeoutMs);

    const handler = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const msg = event.data as {
        source?: string;
        requestId?: string;
        ok?: boolean;
        data?: T;
        error?: string;
      } | null;
      if (!msg || msg.source !== EXT_SOURCE || msg.requestId !== requestId) return;

      window.clearTimeout(timer);
      window.removeEventListener('message', handler);
      if (msg.ok === false) {
        reject(new Error(msg.error || 'Extension error'));
      } else {
        resolve(msg.data as T);
      }
    };

    window.addEventListener('message', handler);
    window.postMessage(
      {
        source: WEB_SOURCE,
        requestId,
        action,
        payload,
      },
      window.location.origin,
    );
  });
}

export async function pingExtension(): Promise<{ connected: boolean; version?: string }> {
  try {
    const res = await sendToExtension<{ ok: boolean; version?: string }>('PING', undefined, 800);
    return { connected: Boolean(res?.ok), version: res?.version };
  } catch {
    return { connected: false };
  }
}

export async function syncTokensToExtension(): Promise<boolean> {
  const { accessToken, refreshToken } = getStoredTokens();
  if (!accessToken || !refreshToken) return false;
  try {
    await sendToExtension('SYNC_AUTH_TOKENS', { accessToken, refreshToken }, 1200);
    return true;
  } catch {
    return false;
  }
}

export async function startExtensionBatchApply(options: {
  itemIds?: string[];
  fallbackToNormal: boolean;
  openTabsInBackground?: boolean;
}): Promise<ExtensionBatchStatus> {
  await syncTokensToExtension();
  return sendToExtension<ExtensionBatchStatus>('START_BATCH_APPLY', options, 3500);
}

export async function stopExtensionBatchApply(): Promise<ExtensionBatchStatus> {
  return sendToExtension<ExtensionBatchStatus>('STOP_BATCH_APPLY', undefined, 2000);
}

export async function getExtensionBatchStatus(): Promise<ExtensionBatchStatus | null> {
  try {
    return await sendToExtension<ExtensionBatchStatus>('GET_BATCH_STATUS', undefined, 1000);
  } catch {
    return null;
  }
}

export function subscribeExtensionBatchProgress(
  listener: (status: ExtensionBatchStatus) => void,
): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const handler = (event: MessageEvent) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const msg = event.data as {
      source?: string;
      type?: string;
      status?: ExtensionBatchStatus;
    } | null;
    if (msg?.source === EXT_SOURCE && msg.type === 'BATCH_PROGRESS' && msg.status) {
      listener(msg.status);
    }
  };
  window.addEventListener('message', handler);
  return () => window.removeEventListener('message', handler);
}
