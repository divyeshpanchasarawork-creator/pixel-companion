const DEFAULT_BRIDGE_URL = 'ws://127.0.0.1:7123/ws/bridge/youtube-music';
let bridgeUrl = DEFAULT_BRIDGE_URL;
let socket = null;
let reconnectTimer = null;
let lastSent = '';

function qs(selectors) {
  for (const selector of selectors) {
    const node = document.querySelector(selector);
    if (node) return node;
  }
  return null;
}

function textFrom(node) {
  if (!node) return '';
  return (node.textContent || '').trim();
}

function parseTime(value) {
  if (!value) return 0;
  const parts = value.trim().split(':').map((part) => Number.parseInt(part, 10));
  if (parts.some((part) => Number.isNaN(part))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0];
}

function clampVolume(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 50;
  return Math.max(0, Math.min(100, Math.round(num)));
}

function getPlaybackState() {
  const video = document.querySelector('video');
  const playerBar = qs(['ytmusic-player-bar', 'ytmusic-app-layout ytmusic-player-bar']);
  const title = textFrom(qs(['ytmusic-player-bar .title', '.ytmusic-player-bar .title', '.title.ytmusic-player-bar']));
  const subtitle = textFrom(qs(['ytmusic-player-bar .byline', '.ytmusic-player-bar .byline', '.byline.ytmusic-player-bar']));
  const subtitleParts = subtitle.split('•').map((part) => part.trim()).filter(Boolean);
  const artist = subtitleParts[0] || 'Unknown artist';
  const album = subtitleParts[1] || 'YouTube Music';
  const artworkNode = qs(['ytmusic-player-bar img', '#song-image img', '.thumbnail-image-wrapper img']);
  const artworkUrl = artworkNode ? (artworkNode.currentSrc || artworkNode.src || '') : '';
  const timeInfo = textFrom(qs(['ytmusic-player-bar .time-info', '.time-info.ytmusic-player-bar']));
  let durationSeconds = video && Number.isFinite(video.duration) ? Math.floor(video.duration) : 0;
  let positionSeconds = video && Number.isFinite(video.currentTime) ? Math.floor(video.currentTime) : 0;
  if (timeInfo.includes('/')) {
    const parts = timeInfo.split('/').map((part) => part.trim());
    if (parts.length === 2) {
      const parsedPos = parseTime(parts[0]);
      const parsedDur = parseTime(parts[1]);
      if (parsedPos) positionSeconds = parsedPos;
      if (parsedDur) durationSeconds = parsedDur;
    }
  }
  const volume = video && typeof video.volume === 'number' ? clampVolume(video.volume * 100) : 50;
  const playbackState = video && !video.paused ? 'PLAYING' : 'PAUSED';
  const id = (title + '|' + artist).toLowerCase().replace(/\s+/g, '-').slice(0, 120) || 'ytm-unknown';
  return {
    id,
    title: title || 'Unknown title',
    artist,
    album,
    artworkUrl,
    durationSeconds,
    positionSeconds,
    volume,
    playbackState
  };
}

function send(message) {
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  socket.send(JSON.stringify(message));
}

function sendState(force) {
  const payload = getPlaybackState();
  if (!payload.title) return;
  const serialized = JSON.stringify(payload);
  if (!force && serialized === lastSent) return;
  lastSent = serialized;
  send({ type: 'BRIDGE_STATE', payload });
  try { chrome.runtime.sendMessage({ type: 'bridge:nowPlaying', nowPlaying: { title: payload.title, artist: payload.artist, playbackState: payload.playbackState } }); } catch (_) {}
}

function clickButton(selectors) {
  const node = qs(selectors);
  if (!node) return false;
  node.click();
  return true;
}

function setVolume(nextVolume) {
  const video = document.querySelector('video');
  if (!video) return false;
  video.volume = clampVolume(nextVolume) / 100;
  return true;
}

function handleCommand(action) {
  const video = document.querySelector('video');
  let ok = false;
  switch (action) {
    case 'PLAY':
      if (video) { void video.play(); ok = true; } else { ok = clickButton(['#play-pause-button', 'tp-yt-paper-icon-button.play-pause-button']); }
      break;
    case 'PAUSE':
      if (video) { video.pause(); ok = true; } else { ok = clickButton(['#play-pause-button', 'tp-yt-paper-icon-button.play-pause-button']); }
      break;
    case 'TOGGLE_PLAY':
      if (video) {
        if (video.paused) { void video.play(); } else { video.pause(); }
        ok = true;
      } else {
        ok = clickButton(['#play-pause-button', 'tp-yt-paper-icon-button.play-pause-button']);
      }
      break;
    case 'NEXT':
      ok = clickButton(['.next-button', '#left-controls .next-button', 'tp-yt-paper-icon-button.next-button']);
      break;
    case 'PREVIOUS':
      ok = clickButton(['.previous-button', '#left-controls .previous-button', 'tp-yt-paper-icon-button.previous-button']);
      break;
    case 'VOLUME_UP':
      ok = setVolume(getPlaybackState().volume + 10);
      break;
    case 'VOLUME_DOWN':
      ok = setVolume(getPlaybackState().volume - 10);
      break;
    default:
      ok = false;
  }
  setTimeout(() => sendState(true), 250);
  return ok;
}

function reportStatus(connected, error) {
  try {
    chrome.runtime.sendMessage({
      type: 'bridge:status',
      connected: Boolean(connected),
      error: error || '',
      nowPlaying: getPlaybackState()
    });
  } catch (_) {}
}

function connect() {
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;
  try {
    socket = new WebSocket(bridgeUrl);
  } catch (_) {
    reportStatus(false, 'Invalid bridge URL');
    scheduleReconnect();
    return;
  }
  socket.addEventListener('open', () => {
    send({ type: 'BRIDGE_HELLO', userAgent: navigator.userAgent, source: 'youtube-music', version: '0.2.0' });
    sendState(true);
    reportStatus(true, '');
  });
  socket.addEventListener('message', (event) => {
    try {
      const message = JSON.parse(event.data);
      if (message.type === 'BRIDGE_COMMAND') {
        const ok = handleCommand(message.action);
        send({ type: 'BRIDGE_ACK', requestId: message.requestId, action: message.action, ok });
      }
    } catch (_) {
    }
  });
  socket.addEventListener('close', () => {
    reportStatus(false, 'Disconnected');
    scheduleReconnect();
  });
  socket.addEventListener('error', () => {
    reportStatus(false, 'Connection error');
    try { socket.close(); } catch (_) {}
  });
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, 2000);
}

function start() {
  setInterval(() => {
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      connect();
      return;
    }
    sendState(false);
  }, 1000);
  connect();
}

try {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message && message.type === 'bridge:retry') {
      if (socket) { try { socket.close(); } catch (_) {} }
      connect();
      sendResponse({ ok: true });
      return true;
    }
    return false;
  });
} catch (_) {}

function isAllowedBridgeUrl(value) {
  try {
    const url = new URL(value);
    const isLocalHost = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    return (url.protocol === 'ws:' || url.protocol === 'wss:') && isLocalHost && url.pathname === '/ws/bridge/youtube-music';
  } catch {
    return false;
  }
}

function loadConfigAndStart() {
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    chrome.storage.local.get({ bridgeUrl: DEFAULT_BRIDGE_URL }, (result) => {
      if (result && typeof result.bridgeUrl === 'string' && isAllowedBridgeUrl(result.bridgeUrl.trim())) {
        bridgeUrl = result.bridgeUrl.trim();
      }
      start();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.bridgeUrl) return;
      const next = changes.bridgeUrl.newValue;
      if (typeof next !== 'string' || !isAllowedBridgeUrl(next.trim()) || next.trim() === bridgeUrl) return;
      bridgeUrl = next.trim();
      if (socket) {
        try { socket.close(); } catch (_) {}
      }
    });
    return;
  }
  start();
}

loadConfigAndStart();
