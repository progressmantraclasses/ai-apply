const WEB_SOURCE = 'APPLYPILOT_WEB';
const EXT_SOURCE = 'APPLYPILOT_EXTENSION';

try {
  window.postMessage({ source: EXT_SOURCE, type: 'BRIDGE_READY' }, window.location.origin);
} catch {
  // Ignore if window origin cannot be messaged during initial document parse
}

const ALLOWED_ACTIONS = new Set([
  'PING',
  'SYNC_AUTH_TOKENS',
  'START_BATCH_APPLY',
  'STOP_BATCH_APPLY',
  'GET_BATCH_STATUS',
  'GET_DISCOVERY_PLATFORMS',
  'START_DISCOVERY',
  'GET_DISCOVERY',
  'STOP_DISCOVERY',
  'CLEAR_DISCOVERY',
]);

window.addEventListener('message', (event: MessageEvent) => {
  if (event.source !== window || event.origin !== window.location.origin) return;
  const data = event.data as {
    source?: string;
    requestId?: string;
    action?: string;
    payload?: unknown;
  } | null;

  if (!data || data.source !== WEB_SOURCE || !data.requestId || !data.action) return;
  if (!ALLOWED_ACTIONS.has(data.action)) {
    window.postMessage(
      {
        source: EXT_SOURCE,
        requestId: data.requestId,
        ok: false,
        error: 'Unsupported bridge action',
      },
      window.location.origin,
    );
    return;
  }

  try {
    chrome.runtime.sendMessage(
      {
        type: `BRIDGE_${data.action}`,
        payload: data.payload,
      },
      (response) => {
        const lastError = chrome.runtime.lastError?.message;
        if (lastError) {
          window.postMessage(
            {
              source: EXT_SOURCE,
              requestId: data.requestId,
              ok: false,
              error: lastError,
            },
            window.location.origin,
          );
          return;
        }
        if (response && typeof response === 'object' && 'error' in response && response.error) {
          window.postMessage(
            {
              source: EXT_SOURCE,
              requestId: data.requestId,
              ok: false,
              error: String(response.error),
            },
            window.location.origin,
          );
          return;
        }
        window.postMessage(
          {
            source: EXT_SOURCE,
            requestId: data.requestId,
            ok: true,
            data: response,
          },
          window.location.origin,
        );
      },
    );
  } catch (err) {
    window.postMessage(
      {
        source: EXT_SOURCE,
        requestId: data.requestId,
        ok: false,
        error: err instanceof Error ? err.message : 'Extension bridge error',
      },
      window.location.origin,
    );
  }
});

chrome.runtime.onMessage.addListener(
  (message: { type?: string; status?: unknown }, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || sender.tab) {
      return false;
    }
    if (message?.type === 'PULL_WEB_TOKENS') {
      try {
        sendResponse({
          accessToken: window.localStorage.getItem('applypilot_access_token'),
          refreshToken: window.localStorage.getItem('applypilot_refresh_token'),
        });
      } catch {
        sendResponse({ accessToken: null, refreshToken: null });
      }
      return false;
    }
    if (message?.type === 'BATCH_PROGRESS' && message.status) {
      window.postMessage(
        {
          source: EXT_SOURCE,
          type: 'BATCH_PROGRESS',
          status: message.status,
        },
        window.location.origin,
      );
    }
    return false;
  },
);
