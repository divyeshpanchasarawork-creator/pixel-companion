const DEFAULT_URL = 'ws://127.0.0.1:7123/ws/bridge/youtube-music';
const KEY = 'bridgeUrl';

const state = {
  bridgeUrl: DEFAULT_URL,
  companionConnected: false,
  youtubeTab: false,
  lastError: '',
  nowPlaying: null
};

function isAllowedBridgeUrl(value) {
  try {
    const url = new URL(value);
    const isLocalHost = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    return (url.protocol === 'ws:' || url.protocol === 'wss:') && isLocalHost && url.pathname === '/ws/bridge/youtube-music';
  } catch {
    return false;
  }
}

async function loadUrl() {
  const stored = await chrome.storage.local.get([KEY]);
  const value = stored[KEY] || DEFAULT_URL;
  state.bridgeUrl = isAllowedBridgeUrl(value) ? value : DEFAULT_URL;
}

async function refreshYouTubeTab() {
  try {
    const tabs = await chrome.tabs.query({ url: 'https://music.youtube.com/*' });
    state.youtubeTab = tabs.length > 0;
  } catch {
    state.youtubeTab = false;
  }
  await updateBadge();
}

async function updateBadge() {
  const ok = state.companionConnected && state.youtubeTab;
  try {
    await chrome.action.setBadgeText({ text: ok ? '' : ' ' });
    await chrome.action.setBadgeBackgroundColor({ color: ok ? '#1f7a45' : '#d2d2d7' });
    await chrome.action.setTitle({ title: ok ? 'Pixel Companion Bridge: Connected' : 'Pixel Companion Bridge: Open YouTube Music' });
  } catch {}
}

chrome.runtime.onInstalled.addListener(async (details) => {
  await loadUrl();
  if (details.reason === 'install') {
    try { await chrome.tabs.create({ url: chrome.runtime.getURL('welcome.html') }); } catch {}
  }
});

chrome.runtime.onStartup.addListener(loadUrl);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[KEY]) {
    const next = changes[KEY].newValue;
    state.bridgeUrl = isAllowedBridgeUrl(next) ? next : DEFAULT_URL;
  }
});

chrome.tabs.onCreated.addListener(refreshYouTubeTab);
chrome.tabs.onRemoved.addListener(refreshYouTubeTab);
chrome.tabs.onUpdated.addListener((_id, changeInfo) => {
  if (changeInfo.status === 'complete' || changeInfo.url) refreshYouTubeTab();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    if (!message || !message.type) return { ok: false };
    if (message.type === 'bridge:status') {
      state.companionConnected = Boolean(message.connected);
      state.lastError = message.error || '';
      if (message.nowPlaying) state.nowPlaying = message.nowPlaying;
      await refreshYouTubeTab();
      return { ok: true };
    }
    if (message.type === 'bridge:nowPlaying') {
      state.nowPlaying = message.nowPlaying || null;
      return { ok: true };
    }
    if (message.type === 'popup:getState') {
      await loadUrl();
      await refreshYouTubeTab();
      return { ok: true, state: { ...state } };
    }
    if (message.type === 'popup:openStudio') {
      await chrome.tabs.create({ url: 'http://127.0.0.1:7123/studio/' });
      return { ok: true };
    }
    if (message.type === 'popup:openYouTubeMusic') {
      await chrome.tabs.create({ url: 'https://music.youtube.com/' });
      return { ok: true };
    }
    if (message.type === 'popup:retry') {
      const tabs = await chrome.tabs.query({ url: 'https://music.youtube.com/*' });
      for (const tab of tabs) {
        try { await chrome.tabs.sendMessage(tab.id, { type: 'bridge:retry' }); } catch {}
      }
      return { ok: true, tabs: tabs.length };
    }
    return { ok: false };
  })().then(sendResponse);
  return true;
});

loadUrl();
refreshYouTubeTab();
