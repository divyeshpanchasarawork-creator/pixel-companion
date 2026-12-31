import { Actions, formatTime } from './protocol.js';
import { createStore } from './state-store.js';
import { SimulatedDevice } from './simulated-device.js';
import { bindDashboardControls, bindDeviceControls, bindKeyboard, renderAdvanced, renderDashboard, renderDevice, restoreDashboardState } from './ui.js';
import { bindVirtualPod, createVirtualPod, patchVirtualPod, renderVirtualPod } from './virtual-pod.js';

function deriveWsUrl() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return proto + '//' + location.host + '/ws/pixelpod';
}

const store = createStore();
const deviceRoot = document.getElementById('device-root');
const dashboardRoot = document.getElementById('dashboard-root');
const advancedRoot = document.getElementById('advanced-root');
const virtualPodRoot = document.getElementById('virtual-pod-root');
const virtualPod = createVirtualPod();
let lastTitle = '';
let lastDeviceSignature = '';
let lastVirtualPodSignature = '';

function syncArtworkFallback(root = deviceRoot) {
  const art = root.querySelector('[data-testid="artwork"]');
  if (!art) return;
  const img = art.querySelector('img.artwork-img');
  const showFallback = (broken) => {
    art.classList.toggle('no-image', true);
    art.classList.toggle('has-image', false);
    art.classList.toggle('image-error', Boolean(broken));
    if (img) img.hidden = true;
    const empty = art.querySelector('.artwork-empty');
    if (empty) empty.removeAttribute('aria-hidden');
  };
  const showImage = () => {
    art.classList.toggle('no-image', false);
    art.classList.toggle('has-image', true);
    art.classList.remove('image-error');
    if (img) img.hidden = false;
    const empty = art.querySelector('.artwork-empty');
    if (empty) empty.setAttribute('aria-hidden', 'true');
  };

  if (!img || !img.getAttribute('src')) {
    showFallback(false);
    return;
  }
  if (img.dataset.fallbackBound !== 'true') {
    img.dataset.fallbackBound = 'true';
    img.addEventListener('load', () => {
      if (img.naturalWidth > 0) showImage();
      else showFallback(true);
    });
    img.addEventListener('error', () => showFallback(true));
  }
  if (img.complete) {
    if (img.naturalWidth > 0) showImage();
    else showFallback(true);
  } else {
    showImage();
  }
}

function syncTrackMarquee() {
  const title = deviceRoot.querySelector('[data-testid="song-title"]');
  const first = deviceRoot.querySelector('.track-title-text:not(.track-title-copy)');
  if (!title || !first) return;
  const currentTitle = (first.textContent || '').trim();
  const titleChanged = currentTitle !== lastTitle;
  if (titleChanged) {
    lastTitle = currentTitle;
    title.classList.remove('title-changed');
    // restart subtle fade on track change
    void title.offsetWidth;
    title.classList.add('title-changed');
  }

  const apply = () => {
    const t = deviceRoot.querySelector('[data-testid="song-title"]');
    const f = deviceRoot.querySelector('.track-title-text:not(.track-title-copy)');
    if (!t || !f) return;
    // Reset to measurement state
    t.classList.remove('is-marquee');
    t.style.removeProperty('--marquee-distance');
    t.style.removeProperty('--marquee-duration');
    const containerWidth = t.clientWidth;
    const textWidth = Math.ceil(f.getBoundingClientRect().width || f.scrollWidth || 0);
    const overflow = textWidth - containerWidth;
    if (overflow <= 6 || containerWidth <= 0) return;
    const gap = 40;
    const distance = textWidth + gap;
    const duration = Math.max(10, Math.min(30, distance / 22));
    t.style.setProperty('--marquee-distance', distance + 'px');
    t.style.setProperty('--marquee-duration', duration + 's');
    t.classList.add('is-marquee');
  };

  // Measure after layout settles (fonts/width changes can make first pass incorrect).
  apply();
  requestAnimationFrame(() => requestAnimationFrame(apply));
  setTimeout(apply, 120);
  setTimeout(apply, 500);
}

let marqueeMeasureFrame = 0;
let marqueeMeasureTimer = 0;

function scheduleMarqueeRemeasure() {
  if (marqueeMeasureFrame) cancelAnimationFrame(marqueeMeasureFrame);
  if (marqueeMeasureTimer) clearTimeout(marqueeMeasureTimer);
  marqueeMeasureFrame = requestAnimationFrame(() => {
    marqueeMeasureFrame = 0;
    syncTrackMarquee();
    marqueeMeasureTimer = setTimeout(() => {
      marqueeMeasureTimer = 0;
      syncTrackMarquee();
    }, 160);
  });
}

function syncPodMarquee() {
  if (!virtualPodRoot) return;
  const items = [
    { selector: '.pod-title-line', textSelector: '.pod-title-text:not(.pod-title-copy)', distanceVar: '--pod-marquee-distance', durationVar: '--pod-marquee-duration' },
    { selector: '.pod-artist-line', textSelector: '.pod-artist-text:not(.pod-artist-copy)', distanceVar: '--pod-marquee-distance', durationVar: '--pod-marquee-duration' }
  ];
  for (const item of items) {
    const line = virtualPodRoot.querySelector(item.selector);
    const first = line && line.querySelector(item.textSelector);
    if (!line || !first) continue;
    line.classList.remove('is-marquee');
    line.style.removeProperty(item.distanceVar);
    line.style.removeProperty(item.durationVar);
    const lineWidth = line.clientWidth;
    const textWidth = Math.ceil(first.getBoundingClientRect().width || first.scrollWidth || 0);
    const overflow = textWidth - lineWidth;
    if (overflow <= 6 || lineWidth <= 0) continue;
    const gap = 16;
    const distance = textWidth + gap;
    const duration = Math.max(8, Math.min(24, distance / 16));
    line.style.setProperty(item.distanceVar, `${distance}px`);
    line.style.setProperty(item.durationVar, `${duration}s`);
    line.classList.add('is-marquee');
  }
}

let podMarqueeFrame = 0;
let podMarqueeTimer = 0;

function schedulePodMarqueeRemeasure() {
  if (podMarqueeFrame) cancelAnimationFrame(podMarqueeFrame);
  if (podMarqueeTimer) clearTimeout(podMarqueeTimer);
  podMarqueeFrame = requestAnimationFrame(() => {
    podMarqueeFrame = 0;
    syncPodMarquee();
    podMarqueeTimer = setTimeout(() => {
      podMarqueeTimer = 0;
      syncPodMarquee();
    }, 160);
  });
}

function virtualPodSignature(state, podState) {
  const np = state.nowPlaying || {};
  const song = np.song || {};
  return JSON.stringify({
    t: song.title || '',
    a: song.artist || '',
    art: song.artworkUrl || '',
    d: Number.isFinite(song.durationSeconds) ? song.durationSeconds : 0,
    p: np.playbackState || '',
    v: Number.isFinite(podState.volumePreview) ? Math.round(podState.volumePreview) : (Number.isFinite(np.volume) ? Math.round(np.volume) : 0),
    display: podState.displayMode || 'st7735',
    net: !!state.networkAvailable,
    ws: state.wsConnection || '',
    srv: state.serverConnection || '',
    prov: state.provider || '',
    bridge: !!state.bridgeConnected
  });
}

function renderPodView() {
  if (!virtualPodRoot) return;
  const state = store.getState();
  const podState = virtualPod.getState();
  const signature = virtualPodSignature(state, podState);
  if (signature === lastVirtualPodSignature && virtualPodRoot.querySelector('.pod-screen')) {
    patchVirtualPod(virtualPodRoot, state, podState);
    return;
  }
  lastVirtualPodSignature = signature;
  renderVirtualPod(virtualPodRoot, state, podState);
  schedulePodMarqueeRemeasure();
}

function deviceSignature(state) {
  const np = state.nowPlaying || {};
  const song = np.song || {};
  return JSON.stringify({
    t: song.title || '',
    a: song.artist || '',
    al: song.album || '',
    art: song.artworkUrl || '',
    d: Number.isFinite(song.durationSeconds) ? song.durationSeconds : 0,
    p: np.playbackState || '',
    v: Number.isFinite(np.volume) ? Math.round(np.volume) : 0,
    net: !!state.networkAvailable,
    ws: state.wsConnection || '',
    srv: state.serverConnection || '',
    prov: state.provider || '',
    tab: state.controlledTab?.title || ''
  });
}

function patchDeviceProgress(state) {
  const np = state.nowPlaying || {};
  const song = np.song || {};
  const duration = Number.isFinite(song.durationSeconds) ? song.durationSeconds : 0;
  const position = Math.min(Number.isFinite(np.positionSeconds) ? np.positionSeconds : 0, duration || (Number.isFinite(np.positionSeconds) ? np.positionSeconds : 0));
  const progress = duration > 0 ? Math.min(100, Math.max(0, (position / duration) * 100)) : 0;
  const cur = deviceRoot.querySelector('[data-testid="time-current"]');
  const total = deviceRoot.querySelector('[data-testid="time-total"]');
  const fill = deviceRoot.querySelector('.progress-fill');
  const bar = deviceRoot.querySelector('[role="progressbar"]');
  if (cur) cur.textContent = formatTime(position);
  if (total) total.textContent = formatTime(duration);
  if (fill) fill.style.width = progress + '%';
  if (bar) {
    bar.setAttribute('aria-valuemax', String(duration));
    bar.setAttribute('aria-valuenow', String(Math.floor(position)));
  }
}

function render() {
  const state = store.getState();
  const note = document.getElementById('topbar-note');
  if (note) {
    if (state.provider === 'esp32-bridge') note.textContent = 'Pixel Pod · Local runtime';
    else if (state.provider === 'youtube-music-bridge') note.textContent = 'Mac test mode · YouTube Music bridge';
    else note.textContent = 'Mac test mode · Local companion';
  }
  const overall = document.getElementById('overall-pill');
  if (overall) {
    const bridgeRequired = state.provider === 'youtube-music-bridge' || state.provider === 'esp32-bridge';
    const bridgeOk = !bridgeRequired || state.bridgeConnected;
    const ready = state.serverConnection === 'connected' && bridgeOk;
    overall.className = `status-indicator ${ready ? 'good' : (state.serverConnection === 'connected' ? 'warn' : 'bad')}`;
    overall.innerHTML = `<span class="dot" aria-hidden="true"></span><span class="status-indicator-text">${ready ? 'Ready' : (state.serverConnection === 'connected' ? 'Waiting for bridge' : 'Not connected')}</span>`;
  }

  const sig = deviceSignature(state);
  if (sig !== lastDeviceSignature || !deviceRoot.querySelector('[data-testid="song-title"]')) {
    renderDevice(deviceRoot, state);
    lastDeviceSignature = sig;
    syncArtworkFallback(deviceRoot);
    syncTrackMarquee();
  } else {
    patchDeviceProgress(state);
    syncArtworkFallback(deviceRoot);
  }

  renderDashboard(dashboardRoot, state);
  renderPodView();
  if (advancedRoot) {
    const scroll = [...advancedRoot.querySelectorAll('.log-list')].map((el) => el.scrollTop);
    renderAdvanced(advancedRoot, state);
    restoreDashboardState(advancedRoot, scroll);
  }
}

store.subscribe(render);
render();

const pod = new SimulatedDevice({
  baseUrl: '',
  wsUrl: deriveWsUrl(),
  deviceId: 'pixelcompanion-01',
  clientType: 'SIMULATED',
  onEvent: handlePodEvent
});

function handlePodEvent(event) {
  const { type, payload } = event;
  switch (type) {
    case 'log':
      store.dispatch({ type: 'log/add', level: payload.level, kind: payload.kind || 'info', message: payload.message, at: event.at });
      break;
    case 'status':
      if (Object.prototype.hasOwnProperty.call(payload, 'networkAvailable')) {
        store.dispatch({ type: 'network/set', available: payload.networkAvailable });
        if (!payload.networkAvailable) {
          store.dispatch({ type: 'server/status', status: 'disconnected' });
          store.dispatch({ type: 'ws/status', status: 'disconnected' });
          store.dispatch({ type: 'device/status', status: 'disconnected' });
        }
      }
      break;
    case 'statusPayload':
      store.dispatch({ type: 'server/status', status: 'connected' });
      if (payload && payload.provider) {
        store.dispatch({ type: 'provider/set', provider: payload.provider });
      }
      if (payload && typeof payload.bridgeConnected === 'boolean') {
        store.dispatch({ type: 'bridge/set', connected: payload.bridgeConnected });
      }
      if (payload && Object.prototype.hasOwnProperty.call(payload, 'controlledTab')) {
        store.dispatch({ type: 'controlledTab/set', tab: payload.controlledTab || null });
      }
      if (payload && Object.prototype.hasOwnProperty.call(payload, 'lastCommandAck')) {
        store.dispatch({ type: 'commandAck/set', ack: payload.lastCommandAck || null });
      }
      const bridgeProvider = payload && (payload.provider === 'youtube-music-bridge' || payload.provider === 'esp32-bridge');
      if (payload && payload.playback && (bridgeProvider || store.getState().wsConnection !== 'connected')) {
        store.dispatch({ type: 'nowPlaying/set', payload: payload.playback });
        if (Number.isFinite(payload.playback.volume)) virtualPod.set({ volumePreview: payload.playback.volume });
      }
      if (payload && payload.device) {
        store.dispatch({ type: 'device/state', payload: payload.device });
      }
      break;
    case 'state':
      store.dispatch({ type: 'server/status', status: 'connected' });
      store.dispatch({ type: 'nowPlaying/set', payload });
      if (payload && Number.isFinite(payload.volume)) virtualPod.set({ volumePreview: payload.volume });
      break;
    case 'deviceState':
      store.dispatch({ type: 'device/state', payload });
      if (payload && payload.state === 'CONNECTED') {
        store.dispatch({ type: 'device/status', status: 'connected' });
      } else if (payload && payload.state === 'DISCONNECTED') {
        store.dispatch({ type: 'device/status', status: 'disconnected' });
      }
      break;
    case 'connection': {
      const phase = payload.phase;
      if (phase === 'open' || phase === 'connected') {
        store.dispatch({ type: 'ws/status', status: 'connected' });
        store.dispatch({ type: 'device/status', status: 'connected' });
        store.dispatch({ type: 'server/status', status: 'connected' });
      } else if (phase === 'connecting') {
        store.dispatch({ type: 'ws/status', status: 'connecting' });
        store.dispatch({ type: 'device/status', status: 'connecting' });
      } else if (phase === 'reconnecting') {
        store.dispatch({ type: 'ws/status', status: 'reconnecting' });
        store.dispatch({ type: 'device/status', status: 'reconnecting' });
      } else if (phase === 'closed' || phase === 'disconnected') {
        store.dispatch({ type: 'ws/status', status: 'disconnected' });
        store.dispatch({ type: 'device/status', status: 'disconnected' });
      }
      break;
    }
    case 'error':
      store.dispatch({ type: 'log/add', level: 'error', kind: 'error', message: payload.message || payload.code || 'Error', at: event.at });
      if (payload.code === 'NETWORK_UNAVAILABLE') {
        store.dispatch({ type: 'server/status', status: 'disconnected' });
      }
      if (payload.code === 'STATUS_HTTP_ERROR' || payload.code === 'COMMAND_HTTP_ERROR') {
        store.dispatch({ type: 'server/status', status: 'error' });
      }
      break;
    case 'commandAck':
      store.dispatch({ type: 'server/status', status: 'connected' });
      if (payload) store.dispatch({ type: 'commandAck/set', ack: payload });
      break;
    default:
      break;
  }
}

async function handleCommand(action) {
  store.dispatch({ type: 'command/sent', action, at: new Date().toISOString() });
  try {
    await pod.sendCommand(action);
  } catch {
  }
}

bindDeviceControls(deviceRoot, handleCommand);
const dashboardHandlers = {
  onToggleNetwork() {
    const next = !store.getState().networkAvailable;
    pod.setNetworkAvailable(next);
    if (next) {
      pod.fetchStatus().catch(() => {});
    }
  },
  onDropWebSocket() {
    pod.dropWebSocket();
  },
  onClearLog() {
    store.dispatch({ type: 'log/clear' });
  }
};
bindDashboardControls(dashboardRoot, dashboardHandlers);
if (advancedRoot) bindDashboardControls(advancedRoot, dashboardHandlers);
bindKeyboard(document, handleCommand);
if (virtualPodRoot) {
  bindVirtualPod(virtualPodRoot, virtualPod, handleCommand);
  virtualPod.subscribe(renderPodView);
}

pod.connect().catch((err) => {
  store.dispatch({ type: 'log/add', level: 'error', kind: 'error', message: 'Initial connect failed: ' + err.message, at: new Date().toISOString() });
  store.dispatch({ type: 'server/status', status: 'disconnected' });
});

window.addEventListener('resize', () => {
  scheduleMarqueeRemeasure();
  schedulePodMarqueeRemeasure();
});
window.addEventListener('orientationchange', () => {
  scheduleMarqueeRemeasure();
  schedulePodMarqueeRemeasure();
});

if ('ResizeObserver' in window) {
  const ro = new ResizeObserver(() => {
    if (deviceRoot.querySelector('[data-testid="song-title"]')) scheduleMarqueeRemeasure();
  });
  ro.observe(deviceRoot);
}

if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(scheduleMarqueeRemeasure).catch(() => {});
}

syncArtworkFallback(deviceRoot);

window.pixelCompanionStudio = { store, device: pod, Actions };
