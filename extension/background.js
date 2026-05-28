const COLLECTOR = 'http://127.0.0.1:58732';

async function getStoredRecording() {
  const data = await chrome.storage.local.get({ recording: false });
  return Boolean(data.recording);
}

async function setStoredRecording(value) {
  await chrome.storage.local.set({ recording: Boolean(value) });
}

async function collectorFetch(path, options = {}) {
  const response = await fetch(`${COLLECTOR}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  if (!response.ok) {
    throw new Error(await response.text());
  }
  return response.json();
}

function isInjectableUrl(url) {
  return /^https?:\/\//i.test(url || '') || /^file:\/\//i.test(url || '');
}

async function injectTab(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ['content.js'],
    });
  } catch (error) {
    // Some pages, such as chrome:// pages and the Chrome Web Store, cannot run extension scripts.
  }
}

async function sendToTab(tabId, message) {
  try {
    await chrome.tabs.sendMessage(tabId, message);
  } catch (error) {
    // The tab may not have the content script yet.
  }
}

async function injectAllTabs() {
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.filter((tab) => isInjectableUrl(tab.url)).map((tab) => injectTab(tab.id)));
}

async function broadcastRecording(value) {
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.filter((tab) => isInjectableUrl(tab.url)).map((tab) => {
    return sendToTab(tab.id, { type: 'setRecording', value });
  }));
}

async function startRecording() {
  await collectorFetch('/api/session/start', {
    method: 'POST',
    body: JSON.stringify({ label: 'manual' }),
  });
  await setStoredRecording(true);
  await injectAllTabs();
  await broadcastRecording(true);
  return getStatus();
}

async function stopRecording() {
  await setStoredRecording(false);
  await broadcastRecording(false);
  await collectorFetch('/api/session/stop', { method: 'POST', body: '{}' });
  return getStatus();
}

async function getStatus() {
  const recording = await getStoredRecording();
  try {
    const status = await collectorFetch('/api/status');
    return {
      collectorReachable: true,
      recording: recording && Boolean(status.active),
      status,
    };
  } catch (error) {
    return {
      collectorReachable: false,
      recording: false,
      error: error.message,
    };
  }
}

async function postEvent(event) {
  return collectorFetch('/api/event', {
    method: 'POST',
    body: JSON.stringify(event),
  });
}

async function captureVisibleTab(context) {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const activeTab = tabs[0];
  if (!activeTab || !activeTab.windowId) return null;

  const screenshotDataUrl = await chrome.tabs.captureVisibleTab(activeTab.windowId, {
    format: 'png',
  });

  const event = {
    type: 'screenshot',
    reason: context.reason || 'manual',
    relatedEventId: context.relatedEventId || null,
    clientTime: new Date().toISOString(),
    tabId: activeTab.id,
    url: activeTab.url || context.url || null,
    title: activeTab.title || context.title || null,
    screenshotDataUrl,
  };
  await postEvent(event);
  return event;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    if (!message || typeof message !== 'object') {
      sendResponse({ ok: false, error: 'Invalid message' });
      return;
    }

    if (message.type === 'startRecording') {
      sendResponse({ ok: true, result: await startRecording() });
      return;
    }

    if (message.type === 'stopRecording') {
      sendResponse({ ok: true, result: await stopRecording() });
      return;
    }

    if (message.type === 'getStatus' || message.type === 'getRecordingState') {
      sendResponse({ ok: true, result: await getStatus() });
      return;
    }

    if (message.type === 'collectorEvent') {
      const recording = await getStoredRecording();
      if (!recording) {
        sendResponse({ ok: true, ignored: true });
        return;
      }
      sendResponse({ ok: true, result: await postEvent(message.event) });
      return;
    }

    if (message.type === 'captureScreenshot') {
      const recording = await getStoredRecording();
      if (!recording) {
        sendResponse({ ok: true, ignored: true });
        return;
      }
      sendResponse({ ok: true, result: await captureVisibleTab(message.context || {}) });
      return;
    }

    if (message.type === 'captureCurrentPage') {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const tab = tabs[0];
      if (tab && isInjectableUrl(tab.url)) {
        await injectTab(tab.id);
        await sendToTab(tab.id, { type: 'captureSnapshot', reason: 'manual_popup' });
      }
      sendResponse({ ok: true });
      return;
    }

    sendResponse({ ok: false, error: 'Unknown message type' });
  })().catch((error) => {
    sendResponse({ ok: false, error: error.message });
  });
  return true;
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete') return;
  const recording = await getStoredRecording();
  if (!recording || !isInjectableUrl(tab.url)) return;
  await injectTab(tabId);
  await sendToTab(tabId, { type: 'setRecording', value: true, reason: 'tab_complete' });
});

chrome.webNavigation.onCommitted.addListener(async (details) => {
  if (details.frameId !== 0) return;
  const recording = await getStoredRecording();
  if (!recording) return;
  await postEvent({
    type: 'navigation',
    reason: details.transitionType || 'committed',
    clientTime: new Date().toISOString(),
    tabId: details.tabId,
    url: details.url,
  });
});
