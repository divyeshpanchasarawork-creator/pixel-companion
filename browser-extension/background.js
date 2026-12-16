const DEFAULT_URL = 'ws://pixelpod.local/ws/bridge/youtube-music';
const KEY = 'bridgeUrl';

const state = {
  bridgeUrl: DEFAULT_URL,
  companionConnected: false,
  youtubeTab: false,
  lastError: '',
  nowPlaying: null
};

let socket = null;
let reconnectTimer = null;
let lastHello = '';

function isAllowedBridgeUrl(value) {
  try {
    const url = new URL(value);
    const host = url.hostname;
    const allowedHost =
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === 'pixelpod.local' ||
      /^192\.168\.\d{1,3}\.\d{1,3}$/.test(host) ||
      /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(host);
    const allowedPath = url.pathname === '/ws/bridge/youtube-music' || url.pathname === '/ws/bridge/youtube-music/';
    return (url.protocol === 'ws:' || url.protocol === 'wss:') && allowedHost && allowedPath;
  } catch {
    return false;
  }
}

async function loadUrl() {
  const stored = await chrome.storage.local.get([KEY]);
  const value = stored[KEY] || DEFAULT_URL;
  state.bridgeUrl = isAllowedBridgeUrl(value) ? value : DEFAULT_URL;
}

async function saveUrl(value) {
  if (!isAllowedBridgeUrl(value)) throw new Error('Use ws://pixelpod.local, localhost, or a local-network IP');
  state.bridgeUrl = value;
  await chrome.storage.local.set({ [KEY]: value });
}

async function getYouTubeTabs() {
  try { return await chrome.tabs.query({ url: 'https://music.youtube.com/*' }); } catch { return []; }
}

async function refreshYouTubeTab() {
  const tabs = await getYouTubeTabs();
  state.youtubeTab = tabs.length > 0;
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

function wsSend(message) {
  if (!socket || socket.readyState !== WebSocket.OPEN) return false;
  socket.send(JSON.stringify(message));
  return true;
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, 2000);
}

function closeSocket() {
  if (socket) {
    try { socket.onclose = null; socket.close(); } catch {}
  }
  socket = null;
}

async function sendCommandToTab(action) {
  const tabs = await getYouTubeTabs();
  const tab = tabs.find((t) => t.audible) || tabs[0];
  if (!tab || !tab.id) throw new Error('Open YouTube Music and play a song');
  const result = await chrome.tabs.sendMessage(tab.id, { type: 'ytm:command', action });
  return Boolean(result && result.ok);
}

async function requestStateFromTab(force) {
  const tabs = await getYouTubeTabs();
  const tab = tabs.find((t) => t.audible) || tabs[0];
  if (!tab || !tab.id) return;
  try {
    const result = await chrome.tabs.sendMessage(tab.id, { type: 'ytm:getState' });
    if (result && result.ok && result.state) {
      state.nowPlaying = { title: result.state.title, artist: result.state.artist, playbackState: result.state.playbackState };
      wsSend({ type: 'BRIDGE_STATE', payload: result.state, force: Boolean(force) });
    }
  } catch {}
}

function connect() {
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;
  try {
    socket = new WebSocket(state.bridgeUrl);
  } catch (e) {
    state.companionConnected = false;
    state.lastError = 'Invalid Pixel Pod address';
    updateBadge();
    scheduleReconnect();
    return;
  }
  socket.onopen = async () => {
    state.companionConnected = true;
    state.lastError = '';
    const hello = { type: 'BRIDGE_HELLO', userAgent: navigator.userAgent, source: 'youtube-music', version: '0.3.0' };
    lastHello = JSON.stringify(hello);
    wsSend(hello);
    await updateBadge();
    await requestStateFromTab(true);
  };
  socket.onmessage = async (event) => {
    try {
      const message = JSON.parse(event.data);
      if (message.type === 'BRIDGE_COMMAND') {
        let ok = false;
        let err = '';
        try { ok = await sendCommandToTab(message.action); }
        catch (e) { err = e && e.message ? e.message : 'Command failed'; }
        wsSend({ type: 'BRIDGE_ACK', requestId: message.requestId, action: message.action, ok, error: err || undefined });
        setTimeout(() => requestStateFromTab(true), 150);
        setTimeout(() => requestStateFromTab(true), 600);
      }
    } catch (_) {}
  };
  socket.onclose = async () => {
    state.companionConnected = false;
    state.lastError = 'Disconnected';
    await updateBadge();
    scheduleReconnect();
  };
  socket.onerror = async () => {
    state.lastError = 'Connection error';
    try { socket.close(); } catch {}
  };
}

async function ensureConnected() {
  await loadUrl();
  if (!socket || socket.readyState === WebSocket.CLOSED) connect();
}

chrome.runtime.onInstalled.addListener(async (details) => {
  await loadUrl();
  if (details.reason === 'install') {
    try { await chrome.tabs.create({ url: chrome.runtime.getURL('welcome.html') }); } catch {}
  }
  connect();
});

chrome.runtime.onStartup.addListener(async () => { await loadUrl(); connect(); });
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area === 'local' && changes[KEY]) {
    const next = changes[KEY].newValue;
    state.bridgeUrl = isAllowedBridgeUrl(next) ? next : DEFAULT_URL;
    closeSocket();
    connect();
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
    if (message.type === 'bridge:state') {
      if (message.nowPlaying) state.nowPlaying = message.nowPlaying;
      wsSend({ type: 'BRIDGE_STATE', payload: message.payload });
      return { ok: true };
    }
    if (message.type === 'popup:getState') {
      await loadUrl();
      await refreshYouTubeTab();
      return { ok: true, state: { ...state } };
    }
    if (message.type === 'popup:openStudio') {
      const url = state.bridgeUrl.startsWith('ws://127.0.0.1') || state.bridgeUrl.startsWith('ws://localhost') ? 'http://127.0.0.1:7123/studio/' : 'http://pixelpod.local/';
      await chrome.tabs.create({ url });
      return { ok: true };
    }
    if (message.type === 'popup:openYouTubeMusic') {
      await chrome.tabs.create({ url: 'https://music.youtube.com/' });
      return { ok: true };
    }
    if (message.type === 'popup:retry') {
      closeSocket();
      connect();
      return { ok: true };
    }
    if (message.type === 'options:getUrl') {
      await loadUrl();
      return { ok: true, url: state.bridgeUrl, defaultUrl: DEFAULT_URL };
    }
    if (message.type === 'options:saveUrl') {
      await saveUrl(message.url);
      closeSocket();
      connect();
      return { ok: true, url: state.bridgeUrl };
    }
    return { ok: false };
  })().then(sendResponse).catch((e) => sendResponse({ ok: false, error: e && e.message ? e.message : String(e) }));
  return true;
});

chrome.alarms.create('pixelpod-keepalive', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== 'pixelpod-keepalive') return;
  await ensureConnected();
  await refreshYouTubeTab();
  if (state.companionConnected) await requestStateFromTab(false);
});

setInterval(async () => {
  await ensureConnected();
  await refreshYouTubeTab();
  if (state.companionConnected) await requestStateFromTab(false);
}, 2000);

loadUrl().then(() => { connect(); refreshYouTubeTab(); });
