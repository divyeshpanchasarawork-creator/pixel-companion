importScripts('bridge-url.js');

const DEFAULT_URL = globalThis.DEFAULT_BRIDGE_URL;
const isAllowedBridgeUrl = globalThis.isAllowedBridgeUrl;
const KEY = 'bridgeUrl';
const TAB_KEY = 'controlledTabId';
const TOKEN_KEY = 'pairingToken';

const state = {
  bridgeUrl: DEFAULT_URL,
  pairingToken: '',
  bridgeId: 'bridge-' + Math.random().toString(16).slice(2) + '-' + Date.now().toString(16),
  stateSeq: 0,
  processedCommands: new Map(),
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
let watchdogTimer = null;
let connectPending = null;
let connectStartedAt = 0;
let connectGeneration = 0;
let authBlocked = false;
let lastWsMessageAt = 0;

function isAllowedPairingToken(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{4,32}$/.test(value.trim());
}

async function loadSettings() {
  const stored = await chrome.storage.local.get([KEY, TAB_KEY, TOKEN_KEY]);
  const value = stored[KEY] || DEFAULT_URL;
  state.bridgeUrl = isAllowedBridgeUrl(value) ? value : DEFAULT_URL;
  state.pairingToken = isAllowedPairingToken(stored[TOKEN_KEY]) ? stored[TOKEN_KEY].trim() : '';
  state.controlledTabId = typeof stored[TAB_KEY] === 'number' ? stored[TAB_KEY] : null;
}

async function saveUrl(value) {
  if (!isAllowedBridgeUrl(value)) throw new Error('Use ws://pixelpod.local/ws/bridge/youtube-music, ws://127.0.0.1:7123/ws/bridge/youtube-music, or a local IP');
  state.bridgeUrl = value;
  await chrome.storage.local.set({ [KEY]: value });
}

async function saveToken(value) {
  const token = String(value || '').trim();
  if (token && !isAllowedPairingToken(token)) throw new Error('Use a 4-32 character pairing token from Pixel Pod');
  state.pairingToken = token;
  await chrome.storage.local.set({ [TOKEN_KEY]: token });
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

function wsSend(message, options = {}) {
  const reconnectOnFail = options.reconnectOnFail !== false;
  if (!socket || socket.readyState !== WebSocket.OPEN) return false;
  try {
    socket.send(JSON.stringify(message));
    return true;
  } catch (_) {
    if (reconnectOnFail) {
      state.companionConnected = false;
      state.lastError = 'Bridge send failed';
      try { closeSocket(); } catch {}
      scheduleReconnect();
      updateBadge();
    }
    return false;
  }
}

function observedPlayer(result, tab) {
  if (!result) return null;
  const player = {
    provider: 'youtube-music',
    tabId: tab && tab.id ? tab.id : null,
    id: result.id || '',
    title: result.title || 'Unknown title',
    artist: result.artist || 'Unknown artist',
    album: result.album || 'YouTube Music',
    artworkUrl: result.artworkUrl || '',
    playbackState: result.playbackState || 'UNKNOWN',
    positionSeconds: Number(result.positionSeconds) || 0,
    durationSeconds: Number(result.durationSeconds) || 0,
    mediaKey: result.id || ''
  };
  if (Number.isFinite(Number(result.volume))) player.volume0_100 = Number(result.volume);
  return player;
}

function controlledTabPayload(tab) {
  if (!tab) return null;
  return { id: tab.id, title: state.controlledTabTitle || tabLabel(tab), auto: !state.controlledTabId };
}

function sendBridgeState(result, tab, options = {}) {
  state.stateSeq += 1;
  wsSend({
    protocolVersion: 1,
    type: 'BRIDGE_STATE',
    bridgeId: state.bridgeId,
    stateSeq: state.stateSeq,
    observedAt: new Date().toISOString(),
    controlledTab: controlledTabPayload(tab),
    player: observedPlayer(result, tab),
    payload: result,
    force: Boolean(options.force),
    reason: options.reason || null
  });
}

function rememberCommand(commandId) {
  if (!commandId) return false;
  if (state.processedCommands.has(commandId)) return true;
  state.processedCommands.set(commandId, Date.now());
  if (state.processedCommands.size > 64) {
    const oldest = state.processedCommands.keys().next().value;
    state.processedCommands.delete(oldest);
  }
  return false;
}

function stopPing() {
  if (pingTimer) {
    clearInterval(pingTimer);
    pingTimer = null;
  }
}

function stopWatchdog() {
  if (watchdogTimer) {
    clearInterval(watchdogTimer);
    watchdogTimer = null;
  }
}

function startPing() {
  stopPing();
  pingTimer = setInterval(() => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    wsSend({ protocolVersion: 1, type: 'BRIDGE_PING', bridgeId: state.bridgeId, ts: Date.now() }, { reconnectOnFail: true });
  }, 15000);
}

function startWatchdog() {
  stopWatchdog();
  watchdogTimer = setInterval(() => {
    if (!socket) return;
    if (socket.readyState === WebSocket.CONNECTING) {
      if (connectStartedAt && Date.now() - connectStartedAt > 10000) {
        state.companionConnected = false;
        state.lastError = 'Bridge connect timeout';
        try { closeSocket(); } catch {}
        scheduleReconnect();
        updateBadge();
      }
      return;
    }
    if (socket.readyState !== WebSocket.OPEN) return;
    if (lastWsMessageAt && Date.now() - lastWsMessageAt > 35000) {
      state.companionConnected = false;
      state.lastError = 'Bridge heartbeat timeout';
      try { closeSocket(); } catch {}
      scheduleReconnect();
      updateBadge();
    }
  }, 5000);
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
  if (reconnectTimer || authBlocked) return;
  const delay = reconnectDelay + Math.floor(Math.random() * 300);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, delay);
  reconnectDelay = Math.min(Math.round(reconnectDelay * 1.7), 15000);
}

function closeSocket() {
  stopPing();
  stopWatchdog();
  connectGeneration += 1;
  connectPending = null;
  connectStartedAt = 0;
  lastWsMessageAt = 0;
  if (socket) {
    try { socket.onclose = null; socket.onerror = null; socket.onmessage = null; socket.onopen = null; socket.close(); } catch {}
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
    sendBridgeState(null, null, { force, reason: 'no-tab' });
    return;
  }
  const result = await getTabState(tab.id);
  if (result) {
    state.nowPlaying = { title: result.title, artist: result.artist, playbackState: result.playbackState };
    sendBridgeState(result, tab, { force });
    return;
  }
  sendBridgeState(null, tab, { force, reason: 'no-player' });
}

async function connect() {
  if (authBlocked) return;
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
      connectStartedAt = Date.now();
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
      state.companionConnected = false;
      state.lastError = '';
      lastWsMessageAt = Date.now();
      reconnectDelay = 1000;
      startPing();
      startWatchdog();
      wsSend({
        protocolVersion: 1,
        type: 'BRIDGE_HELLO',
        bridgeId: state.bridgeId,
        extensionVersion: chrome.runtime.getManifest().version || '0.3.0',
        userAgent: navigator.userAgent,
        source: 'youtube-music',
        capabilities: { actions: ['PLAY', 'PAUSE', 'TOGGLE_PLAY', 'NEXT', 'PREVIOUS', 'VOLUME_UP', 'VOLUME_DOWN'] },
        auth: { pairingToken: state.pairingToken }
      }, { reconnectOnFail: true });
      await refreshYouTubeTab();
      await updateBadge();
    };
    currentSocket.onmessage = async (event) => {
      try {
        const message = JSON.parse(event.data);
        if ((message.protocolVersion | 0) !== 1) return;
        lastWsMessageAt = Date.now();
        if (message.type === 'BRIDGE_WELCOME') {
          if (message.accepted === false) {
            state.companionConnected = false;
            state.lastError = message.errorCode || 'Pairing required';
            authBlocked = true;
            updateBadge();
            try { closeSocket(); } catch {}
          } else {
            authBlocked = false;
            state.companionConnected = true;
            state.lastError = '';
            reconnectDelay = 1000;
            await updateBadge();
            await requestStateFromTab(true);
          }
        } else if (message.type === 'BRIDGE_ERROR') {
          state.companionConnected = false;
          const code = message.code || '';
          state.lastError = code || message.message || 'Bridge error';
          const authError = code === 'AUTH_REQUIRED' || code === 'AUTH_INVALID';
          authBlocked = authError;
          try { closeSocket(); } catch {}
          if (!authError) scheduleReconnect();
          updateBadge();
        } else if (message.type === 'BRIDGE_COMMAND') {
          const commandId = message.commandId || message.requestId || '';
          if (rememberCommand(commandId)) {
            wsSend({
              protocolVersion: 1,
              type: 'BRIDGE_ACK',
              bridgeId: state.bridgeId,
              commandId,
              requestId: message.requestId || commandId,
              action: message.action,
              status: 'DUPLICATE',
              ok: true,
              receivedAt: new Date().toISOString(),
              completedAt: new Date().toISOString(),
              errorCode: null,
              errorMessage: null,
              observedStateSeq: state.stateSeq
            });
            return;
          }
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
              sendBridgeState(observed, tab2, { force: true });
              ok = verifyCommandResult(message.action, before, observed, ok);
            } else {
              sendBridgeState(null, tab2, { force: true, reason: 'no-player' });
            }
          } catch (e) {
            err = e && e.message ? e.message : 'Command failed';
            ok = false;
          }
          const status = ok ? 'EXECUTED' : 'FAILED';
          wsSend({
            protocolVersion: 1,
            type: 'BRIDGE_ACK',
            bridgeId: state.bridgeId,
            commandId,
            requestId: message.requestId || commandId,
            action: message.action,
            status,
            ok,
            error: err || undefined,
            errorCode: ok ? null : 'COMMAND_FAILED',
            errorMessage: err || null,
            receivedAt: new Date().toISOString(),
            completedAt: new Date().toISOString(),
            observedStateSeq: state.stateSeq,
            observedState: observed || undefined
          });
        } else if (message.type === 'BRIDGE_PING') {
          wsSend({ protocolVersion: 1, type: 'BRIDGE_PONG', bridgeId: state.bridgeId, ts: message.ts || Date.now() }, { reconnectOnFail: true });
        } else if (message.type === 'BRIDGE_PONG') {
          lastWsMessageAt = Date.now();
        }
      } catch (_) {}
    };
    currentSocket.onclose = async () => {
      if (socket !== currentSocket) return;
      stopPing();
      stopWatchdog();
      socket = null;
      state.companionConnected = false;
      state.lastError = authBlocked ? state.lastError : 'Disconnected';
      state.nowPlaying = null;
      await updateBadge();
      if (!authBlocked) scheduleReconnect();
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
    authBlocked = false;
    closeSocket();
    reconnectDelay = 1000;
    connect();
  }
  if (changes[TOKEN_KEY]) {
    const token = changes[TOKEN_KEY].newValue;
    state.pairingToken = isAllowedPairingToken(token) ? token.trim() : '';
    authBlocked = false;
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

function isOwnExtensionSender(sender) {
  if (!sender || sender.id !== chrome.runtime.id) return false;
  const prefix = 'chrome-extension://' + chrome.runtime.id + '/';
  return typeof sender.url === 'string' && sender.url.startsWith(prefix);
}

function isYouTubeMusicSender(sender) {
  if (!sender || sender.id && sender.id !== chrome.runtime.id) return false;
  if (!sender.tab || typeof sender.tab.id !== 'number') return false;
  try {
    return new URL(sender.url || sender.origin || '').origin === 'https://music.youtube.com';
  } catch {
    return false;
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    if (!message || !message.type) return { ok: false };
    if (message.type === 'bridge:state') {
      if (!isYouTubeMusicSender(sender)) return { ok: false };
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
      if (message.nowPlaying && typeof message.nowPlaying === 'object') {
        state.nowPlaying = {
          title: String(message.nowPlaying.title || '').slice(0, 256),
          artist: String(message.nowPlaying.artist || '').slice(0, 256),
          playbackState: String(message.nowPlaying.playbackState || '').slice(0, 32)
        };
      }
      let tab = null;
      const tabId = effectiveControlledTabId();
      if (tabId) {
        try { tab = await chrome.tabs.get(tabId); } catch { tab = null; }
      }
      if (!tab && sender && sender.tab) tab = sender.tab;
      if (tab) state.controlledTabTitle = tabLabel(tab);
      sendBridgeState(message.payload, tab);
      return { ok: true };
    }
    if (!isOwnExtensionSender(sender)) return { ok: false };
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
        const port = u.port || (isLocal ? '7123' : '');
        url = (u.protocol === 'wss:' ? 'https://' : 'http://') + u.hostname + (port ? ':' + port : '') + '/studio/';
      } catch {}
      await chrome.tabs.create({ url });
      return { ok: true };
    }
    if (message.type === 'popup:openYouTubeMusic') {
      await chrome.tabs.create({ url: 'https://music.youtube.com/' });
      return { ok: true };
    }
    if (message.type === 'popup:retry') {
      authBlocked = false;
      closeSocket();
      reconnectDelay = 1000;
      connect();
      return { ok: true };
    }
    if (message.type === 'options:getUrl') {
      await loadSettings();
      return { ok: true, url: state.bridgeUrl, defaultUrl: DEFAULT_URL, pairingToken: state.pairingToken };
    }
    if (message.type === 'options:saveUrl') {
      await saveUrl(message.url);
      closeSocket();
      reconnectDelay = 1000;
      connect();
      return { ok: true, url: state.bridgeUrl };
    }
    if (message.type === 'options:saveToken') {
      await saveToken(message.pairingToken);
      closeSocket();
      reconnectDelay = 1000;
      connect();
      return { ok: true, pairingToken: state.pairingToken };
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
