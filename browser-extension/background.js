const DEFAULT_URL = 'ws://pixelpod.local/ws/bridge/youtube-music';
const KEY = 'bridgeUrl';
const TAB_KEY = 'controlledTabId';

const state = {
  bridgeUrl: DEFAULT_URL,
  companionConnected: false,
  youtubeTab: false,
  lastError: '',
  nowPlaying: null,
  controlledTabId: null,
  controlledAutoTabId: null,
  controlledTabTitle: '',
  youtubeTabs: []
};

let socket = null;
let reconnectTimer = null;
let reconnectDelay = 1000;
let pingTimer = null;
let connectPending = null;
let connectGeneration = 0;

function isAllowedBridgeUrl(value) {
  try {
    const url = new URL(value);
    const host = url.hostname;
    const allowedHost =
      host === 'localhost' || host === '127.0.0.1' || host === 'pixelpod.local' ||
      /^192\.168\.\d{1,3}\.\d{1,3}$/.test(host) ||
      /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(host);
    const allowedPath = url.pathname === '/ws/bridge/youtube-music' || url.pathname === '/ws/bridge/youtube-music/';
    return (url.protocol === 'ws:' || url.protocol === 'wss:') && allowedHost && allowedPath;
  } catch {
    return false;
  }
}

async function loadSettings() {
  const stored = await chrome.storage.local.get([KEY, TAB_KEY]);
  const value = stored[KEY] || DEFAULT_URL;
  state.bridgeUrl = isAllowedBridgeUrl(value) ? value : DEFAULT_URL;
  state.controlledTabId = typeof stored[TAB_KEY] === 'number' ? stored[TAB_KEY] : null;
}

async function saveUrl(value) {
  if (!isAllowedBridgeUrl(value)) throw new Error('Use ws://127.0.0.1:7123/ws/bridge/youtube-music, ws://pixelpod.local/ws/bridge/youtube-music, or a local IP');
  state.bridgeUrl = value;
  await chrome.storage.local.set({ [KEY]: value });
}

function companionHealthUrl(value) {
  try {
    const url = new URL(value);
    url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
    url.pathname = '/api/v1/status';
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}

async function waitForCompanion(value = state.bridgeUrl) {
  const url = companionHealthUrl(value);
  if (!url) return false;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2000);
  try {
    const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

async function getTabState(tabId) {
  if (!tabId) return null;
  try {
    const result = await chrome.tabs.sendMessage(tabId, { type: 'ytm:getState' });
    return result && result.ok && result.state ? result.state : null;
  } catch {
    return null;
  }
}

async function ensureContentScript(tab) {
  if (!tab || !tab.id) return false;
  if (await getTabState(tab.id)) return true;
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    return Boolean(await getTabState(tab.id));
  } catch {
    return false;
  }
}

async function getYouTubeTabs() {
  try { return await chrome.tabs.query({ url: 'https://music.youtube.com/*' }); } catch { return []; }
}

function tabLabel(tab) {
  if (!tab) return '';
  const title = (tab.title || 'YouTube Music').replace(/ - YouTube Music$/, '').trim();
  return title || 'YouTube Music';
}

async function pickControlledTab() {
  const tabs = await getYouTubeTabs();
  state.youtubeTabs = tabs.map((t) => ({ id: t.id, title: tabLabel(t), audible: Boolean(t.audible), active: Boolean(t.active), url: t.url || '' }));
  state.youtubeTab = tabs.length > 0;

  if (state.controlledTabId) {
    const selected = tabs.find((t) => t.id === state.controlledTabId);
    if (selected) {
      state.controlledTabTitle = tabLabel(selected);
      state.controlledAutoTabId = null;
      return selected;
    }
    state.controlledTabId = null;
    await chrome.storage.local.remove(TAB_KEY);
  }

  if (state.controlledAutoTabId) {
    const sticky = tabs.find((t) => t.id === state.controlledAutoTabId);
    if (sticky) {
      state.controlledTabTitle = tabLabel(sticky);
      return sticky;
    }
    state.controlledAutoTabId = null;
  }

  const audible = tabs.find((t) => t.audible);
  const active = tabs.find((t) => t.active);
  const chosen = audible || active || tabs[0] || null;
  state.controlledAutoTabId = chosen ? chosen.id : null;
  state.controlledTabTitle = chosen ? tabLabel(chosen) : '';
  return chosen;
}

function effectiveControlledTabId() {
  return state.controlledTabId || state.controlledAutoTabId || null;
}

async function setControlledTab(tabId) {
  state.controlledTabId = typeof tabId === 'number' ? tabId : null;
  state.controlledAutoTabId = null;
  if (state.controlledTabId) await chrome.storage.local.set({ [TAB_KEY]: state.controlledTabId });
  else await chrome.storage.local.remove(TAB_KEY);
  await refreshYouTubeTab();
  await requestStateFromTab(true);
}

async function refreshYouTubeTab() {
  await pickControlledTab();
  await updateBadge();
}

async function updateBadge() {
  const ok = state.companionConnected && state.youtubeTab;
  try {
    await chrome.action.setBadgeText({ text: ok ? '' : ' ' });
    await chrome.action.setBadgeBackgroundColor({ color: ok ? '#1f7a45' : '#d2d2d7' });
    await chrome.action.setTitle({ title: ok ? 'Pixel Companion Bridge: Connected' : 'Pixel Companion Bridge: Not connected' });
  } catch {}
}

function wsSend(message) {
  if (!socket || socket.readyState !== WebSocket.OPEN) return false;
  try {
    socket.send(JSON.stringify(message));
    return true;
  } catch (_) {
    return false;
  }
}

function stopPing() {
  if (pingTimer) {
    clearInterval(pingTimer);
    pingTimer = null;
  }
}

function startPing() {
  stopPing();
  pingTimer = setInterval(() => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    wsSend({ type: 'BRIDGE_PING', ts: Date.now() });
  }, 15000);
}

function verifyCommandResult(action, before, after, dispatchedOk) {
  if (!after) return dispatchedOk;
  if (!before) return dispatchedOk;
  switch (action) {
    case 'PLAY': return after.playbackState === 'PLAYING';
    case 'PAUSE': return after.playbackState === 'PAUSED';
    case 'TOGGLE_PLAY': return before.playbackState !== after.playbackState;
    case 'NEXT':
    case 'PREVIOUS': return (before.title !== after.title) || (before.artist !== after.artist) || dispatchedOk;
    case 'VOLUME_UP': return Number(after.volume) > Number(before.volume) || (Number(before.volume) >= 100 && Number(after.volume) >= 100);
    case 'VOLUME_DOWN': return Number(after.volume) < Number(before.volume) || (Number(before.volume) <= 0 && Number(after.volume) <= 0);
    default: return dispatchedOk;
  }
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  const delay = reconnectDelay;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, delay);
  reconnectDelay = Math.min(Math.round(reconnectDelay * 1.7), 15000);
}

function closeSocket() {
  stopPing();
  connectGeneration += 1;
  connectPending = null;
  if (socket) {
    try { socket.onclose = null; socket.close(); } catch {}
  }
  socket = null;
}

async function sendCommandToTab(action) {
  const tab = await pickControlledTab();
  if (!tab || !tab.id) throw new Error('Open YouTube Music and play a song');
  if (!(await ensureContentScript(tab))) throw new Error('Could not control the YouTube Music tab. Refresh the tab and try again.');
  try {
    const result = await chrome.tabs.sendMessage(tab.id, { type: 'ytm:command', action });
    return Boolean(result && result.ok);
  } catch (e) {
    throw new Error('Could not control the YouTube Music tab. Refresh the tab and try again.');
  }
}

async function requestStateFromTab(force) {
  const tab = await pickControlledTab();
  if (!tab || !tab.id) {
    wsSend({ type: 'BRIDGE_STATE', payload: null, force: Boolean(force), controlledTab: null, reason: 'no-tab' });
    return;
  }
  const result = await getTabState(tab.id);
  if (result) {
    state.nowPlaying = { title: result.title, artist: result.artist, playbackState: result.playbackState };
    wsSend({ type: 'BRIDGE_STATE', payload: result, force: Boolean(force), controlledTab: { id: tab.id, title: state.controlledTabTitle, auto: !state.controlledTabId } });
    return;
  }
  wsSend({ type: 'BRIDGE_STATE', payload: null, force: Boolean(force), controlledTab: { id: tab.id, title: state.controlledTabTitle, auto: !state.controlledTabId }, reason: 'no-state' });
}

async function connect() {
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;
  if (connectPending) return connectPending;

  const generation = connectGeneration;
  const pending = (async () => {
    if (!(await waitForCompanion())) {
      if (generation !== connectGeneration) return;
      state.companionConnected = false;
      state.lastError = 'Waiting for Pixel Pod';
      updateBadge();
      scheduleReconnect();
      return;
    }
    if (generation !== connectGeneration) return;
    try {
      socket = new WebSocket(state.bridgeUrl);
    } catch (e) {
      state.companionConnected = false;
      state.lastError = 'Invalid Pixel Pod address';
      updateBadge();
      scheduleReconnect();
      return;
    }
    const currentSocket = socket;
    currentSocket.onopen = async () => {
      if (generation !== connectGeneration || socket !== currentSocket) return;
      state.companionConnected = true;
      state.lastError = '';
      reconnectDelay = 1000;
      wsSend({ type: 'BRIDGE_HELLO', userAgent: navigator.userAgent, source: 'youtube-music', version: '0.3.0' });
      startPing();
      await refreshYouTubeTab();
      await updateBadge();
      await requestStateFromTab(true);
    };
    currentSocket.onmessage = async (event) => {
      try {
        const message = JSON.parse(event.data);
        if (message.type === 'BRIDGE_COMMAND') {
          let ok = false;
          let err = '';
          let observed = null;
          let before = null;
          try {
            const tab = await pickControlledTab();
            if (tab && tab.id) before = await getTabState(tab.id);
            ok = await sendCommandToTab(message.action);
            await new Promise((r) => setTimeout(r, 350));
            const tab2 = await pickControlledTab();
            if (tab2 && tab2.id) observed = await getTabState(tab2.id);
            if (observed) {
              state.nowPlaying = { title: observed.title, artist: observed.artist, playbackState: observed.playbackState };
              wsSend({ type: 'BRIDGE_STATE', payload: observed, force: true, controlledTab: tab2 ? { id: tab2.id, title: state.controlledTabTitle, auto: !state.controlledTabId } : undefined });
              ok = verifyCommandResult(message.action, before, observed, ok);
            } else {
              if (tab2) wsSend({ type: 'BRIDGE_STATE', payload: null, force: true, controlledTab: { id: tab2.id, title: state.controlledTabTitle, auto: !state.controlledTabId }, reason: 'no-state-after-command' });
            }
          } catch (e) {
            err = e && e.message ? e.message : 'Command failed';
            ok = false;
          }
          wsSend({ type: 'BRIDGE_ACK', requestId: message.requestId, action: message.action, ok, error: err || undefined, observedState: observed || undefined });
        } else if (message.type === 'BRIDGE_PING') {
          wsSend({ type: 'BRIDGE_PONG', ts: Date.now() });
        } else if (message.type === 'BRIDGE_PONG') {
          // keepalive ack
        }
      } catch (_) {}
    };
    currentSocket.onclose = async () => {
      if (socket !== currentSocket) return;
      stopPing();
      state.companionConnected = false;
      state.lastError = 'Disconnected';
      state.nowPlaying = null;
      await updateBadge();
      scheduleReconnect();
    };
    currentSocket.onerror = async () => {
      if (socket !== currentSocket) return;
      state.lastError = 'Connection error';
      try { currentSocket.close(); } catch {}
    };
  })();
  connectPending = pending;
  try {
    await pending;
  } finally {
    if (connectPending === pending) connectPending = null;
  }
}

async function ensureConnected() {
  await loadSettings();
  if (!socket || socket.readyState === WebSocket.CLOSED) connect();
}

chrome.runtime.onInstalled.addListener(async (details) => {
  await loadSettings();
  if (details.reason === 'install') {
    try { await chrome.tabs.create({ url: chrome.runtime.getURL('welcome.html') }); } catch {}
  }
  connect();
});

chrome.runtime.onStartup.addListener(async () => { await loadSettings(); connect(); });
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'local') return;
  if (changes[KEY]) {
    const next = changes[KEY].newValue;
    state.bridgeUrl = isAllowedBridgeUrl(next) ? next : DEFAULT_URL;
    closeSocket();
    reconnectDelay = 1000;
    connect();
  }
  if (changes[TAB_KEY]) {
    state.controlledTabId = typeof changes[TAB_KEY].newValue === 'number' ? changes[TAB_KEY].newValue : null;
    state.controlledAutoTabId = null;
    refreshYouTubeTab().then(() => requestStateFromTab(true));
  }
});

chrome.tabs.onCreated.addListener(refreshYouTubeTab);
chrome.tabs.onRemoved.addListener(async (tabId) => {
  if (tabId === state.controlledTabId) { state.controlledTabId = null; await chrome.storage.local.remove(TAB_KEY); }
  if (tabId === state.controlledAutoTabId) { state.controlledAutoTabId = null; }
  await refreshYouTubeTab();
});
chrome.tabs.onActivated.addListener(refreshYouTubeTab);
chrome.tabs.onUpdated.addListener((_id, changeInfo) => {
  if (changeInfo.status === 'complete' || changeInfo.url || changeInfo.audible !== undefined || changeInfo.title) refreshYouTubeTab();
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    if (!message || !message.type) return { ok: false };
    if (message.type === 'bridge:state') {
      const senderTabId = sender && sender.tab ? sender.tab.id : null;
      const controlledId = effectiveControlledTabId();
      if (typeof senderTabId === 'number') {
        if (!controlledId) {
          state.controlledAutoTabId = senderTabId;
          state.controlledTabTitle = tabLabel(sender.tab);
        } else if (senderTabId !== controlledId) {
          return { ok: true, ignored: true };
        } else if (!state.controlledTabTitle) {
          state.controlledTabTitle = tabLabel(sender.tab);
        }
      }
      if (message.nowPlaying) state.nowPlaying = message.nowPlaying;
      const tabId = effectiveControlledTabId();
      wsSend({
        type: 'BRIDGE_STATE',
        payload: message.payload,
        controlledTab: tabId ? { id: tabId, title: state.controlledTabTitle || (sender?.tab ? tabLabel(sender.tab) : 'YouTube Music'), auto: !state.controlledTabId } : undefined
      });
      return { ok: true };
    }
    if (message.type === 'popup:getState') {
      await loadSettings();
      await refreshYouTubeTab();
      return { ok: true, state: { ...state } };
    }
    if (message.type === 'popup:setTab') {
      await setControlledTab(message.tabId);
      return { ok: true, state: { ...state } };
    }
    if (message.type === 'popup:openStudio') {
      let url = 'http://pixelpod.local/studio/';
      try {
        const u = new URL(state.bridgeUrl);
        const isLocal = u.hostname === '127.0.0.1' || u.hostname === 'localhost';
        url = (u.protocol === 'wss:' ? 'https://' : 'http://') + u.hostname + (isLocal ? ':7123' : '') + '/studio/';
      } catch {}
      await chrome.tabs.create({ url });
      return { ok: true };
    }
    if (message.type === 'popup:openYouTubeMusic') {
      await chrome.tabs.create({ url: 'https://music.youtube.com/' });
      return { ok: true };
    }
    if (message.type === 'popup:retry') {
      closeSocket();
      reconnectDelay = 1000;
      connect();
      return { ok: true };
    }
    if (message.type === 'options:getUrl') {
      await loadSettings();
      return { ok: true, url: state.bridgeUrl, defaultUrl: DEFAULT_URL };
    }
    if (message.type === 'options:saveUrl') {
      await saveUrl(message.url);
      closeSocket();
      reconnectDelay = 1000;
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
}, 5000);

loadSettings().then(() => { connect(); refreshYouTubeTab(); });
