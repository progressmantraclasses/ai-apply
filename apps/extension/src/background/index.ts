import { extensionApi } from '../lib/api';

chrome.runtime.onInstalled.addListener(() => {
  console.log('ApplyPilot Extension installed');
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'PING') {
    sendResponse({ ok: true });
    return false;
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
