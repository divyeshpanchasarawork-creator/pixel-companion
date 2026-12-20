import { Actions } from './protocol.js';

const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

function esc(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function short(text, max = 18) {
  const s = String(text || '');
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

export function createVirtualPod(initial = {}) {
  let state = {
    power: true,
    setupMode: false,
    pairingToken: 'SIM-PAIR-LOCAL-DEV',
    wifiName: 'PixelPod Wi-Fi',
    volumePreview: null,
    lastAction: 'None',
    lastActionAt: 0,
    ...initial
  };
  const listeners = new Set();
  const emit = () => { for (const fn of listeners) fn(getState()); };
  const getState = () => ({ ...state });
  const set = (patch) => { state = { ...state, ...patch }; emit(); };
  const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
  const press = (action) => {
    set({ lastAction: action, lastActionAt: Date.now() });
    return action;
  };
  return { getState, set, subscribe, press };
}

export function renderVirtualPod(root, appState, podState) {
  const np = appState.nowPlaying || {};
  const song = np.song || {};
  const bridgeRequired = appState.provider === 'youtube-music-bridge' || appState.provider === 'esp32-bridge';
  const bridgeOk = !bridgeRequired || appState.bridgeConnected;
  const ready = appState.serverConnection === 'connected' && bridgeOk;
  const volume = Number.isFinite(podState.volumePreview) ? podState.volumePreview : (Number.isFinite(np.volume) ? np.volume : 0);
  const playing = np.playbackState === 'PLAYING';
  const title = song.title || (ready ? 'Waiting for track' : 'Not ready');
  const artist = song.artist || (bridgeRequired && !appState.bridgeConnected ? 'Bridge not connected' : 'Open music source');
  const duration = Number.isFinite(song.durationSeconds) ? song.durationSeconds : 0;
  const position = Math.min(Number.isFinite(np.positionSeconds) ? np.positionSeconds : 0, duration || (Number.isFinite(np.positionSeconds) ? np.positionSeconds : 0));
  const progress = duration > 0 ? Math.min(100, Math.max(0, (position / duration) * 100)) : 0;
  const posText = `${Math.floor(position / 60)}:${String(Math.floor(position % 60)).padStart(2, '0')}`;
  const durText = `${Math.floor(duration / 60)}:${String(Math.floor(duration % 60)).padStart(2, '0')}`;

  const statusLine = !podState.power ? 'OFF'
    : podState.setupMode ? 'SETUP'
    : !ready ? 'BOOTING'
    : (bridgeRequired && !appState.bridgeConnected ? 'NO BRIDGE'
    : (song.title ? (playing ? 'PLAYING' : 'PAUSED') : 'READY'));

  const l1 = !podState.power ? 'Pixel Pod' : podState.setupMode ? 'Wi-Fi Setup' : short(title, 20);
  const l2 = !podState.power ? 'Press power' : podState.setupMode ? `AP: ${podState.wifiName}` : short(artist, 22);
  const l3 = !podState.power ? '' : podState.setupMode ? `Token: ${short(podState.pairingToken, 18)}` : `${posText} / ${durText}`;

  root.innerHTML = `
    <div class="virtual-pod">
      <div class="virtual-pod-head">
        <div>
          <span class="summary-label">Pixel Pod device</span>
          <div class="virtual-pod-title">Simulated hardware</div>
        </div>
        <span class="virtual-pod-pill ${podState.power ? 'good' : ''}">${podState.power ? 'Power on' : 'Power off'}</span>
      </div>

      <div class="device-shell">
        <div class="device-bezel">
          <div class="oled ${podState.power ? '' : 'is-off'}" data-testid="virtual-oled">
            <div class="oled-top">
              <span class="oled-brand">pixelpod</span>
              <span class="oled-status">${esc(statusLine)}</span>
            </div>
            <div class="oled-main">
              <div class="oled-title">${esc(l1)}</div>
              <div class="oled-artist">${esc(l2)}</div>
            </div>
            <div class="oled-progress">
              <div class="oled-progress-bar"><div class="oled-progress-fill" style="width:${podState.power && !podState.setupMode ? progress : 0}%"></div></div>
              <div class="oled-progress-meta">
                <span>${esc(l3 || '')}</span>
                <span>${podState.power ? `Vol ${Math.round(volume)}%` : ''}</span>
              </div>
            </div>
            <div class="oled-footer">
              <span>${podState.power ? (appState.networkAvailable ? 'WiFi' : 'No WiFi') : ''}</span>
              <span>${podState.power && bridgeRequired ? (appState.bridgeConnected ? 'Bridge' : 'No bridge') : ''}</span>
              <span>${podState.power ? (playing ? '▶' : '■') : ''}</span>
            </div>
          </div>
        </div>

        <div class="device-controls" aria-label="Simulated physical controls">
          <button class="hw-btn" type="button" data-vpod="prev" aria-label="Previous">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6h2v12H6zM20 6l-9 6 9 6z"/></svg>
          </button>
          <button class="hw-btn hw-btn-main" type="button" data-vpod="play" aria-label="${playing ? 'Pause' : 'Play'}">
            ${playing
              ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 6h3v12H7zM14 6h3v12h-3z"/></svg>'
              : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5l11 7-11 7z"/></svg>'}
          </button>
          <button class="hw-btn" type="button" data-vpod="next" aria-label="Next">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 6h2v12h-2zM4 6l9 6-9 6z"/></svg>
          </button>
        </div>

        <div class="device-controls device-controls-secondary">
          <button class="hw-btn hw-btn-small" type="button" data-vpod="vol-down" aria-label="Volume down">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 11h14v2H5z"/></svg>
          </button>
          <button class="hw-btn hw-btn-small" type="button" data-vpod="encoder-press" aria-label="Encoder press (play/pause)">
            <span class="hw-btn-label">OK</span>
          </button>
          <button class="hw-btn hw-btn-small" type="button" data-vpod="vol-up" aria-label="Volume up">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5h2v14h-2zM5 11h14v2H5z"/></svg>
          </button>
        </div>
      </div>

      <div class="virtual-controls virtual-controls-secondary">
        <button class="btn btn-small" type="button" data-vpod="reset-wifi">Hold Prev+Next (Wi-Fi reset)</button>
        <button class="btn btn-small" type="button" data-vpod="power">${podState.power ? 'Power off' : 'Power on'}</button>
      </div>
      <p class="virtual-pod-note">Buttons/encoder use the same command path as Studio. OLED mirrors runtime state.</p>
    </div>
  `;
}

export function bindVirtualPod(root, pod, onCommand) {
  const fire = (action) => {
    if (!pod.getState().power) pod.set({ power: true });
    pod.press(action);
    return onCommand(action);
  };
  root.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-vpod]');
    if (!btn) return;
    const key = btn.getAttribute('data-vpod');
    if (key === 'prev') fire(Actions.PREVIOUS);
    else if (key === 'play') fire(Actions.TOGGLE_PLAY);
    else if (key === 'next') fire(Actions.NEXT);
    else if (key === 'vol-down') fire(Actions.VOLUME_DOWN);
    else if (key === 'vol-up') fire(Actions.VOLUME_UP);
    else if (key === 'encoder-press') fire(Actions.TOGGLE_PLAY);
    else if (key === 'power') pod.set({ power: !pod.getState().power });
    else if (key === 'reset-wifi') pod.set({ setupMode: !pod.getState().setupMode, power: true });
  });
  root.addEventListener('wheel', (e) => {
    const oled = e.target.closest('.oled-shell') || e.target.closest('.device-bezel');
    if (!oled || !pod.getState().power) return;
    e.preventDefault();
    const action = e.deltaY < 0 ? Actions.VOLUME_UP : Actions.VOLUME_DOWN;
    const current = pod.getState().volumePreview;
    const base = Number.isFinite(current) ? current : 50;
    pod.set({ volumePreview: clamp(base + (action === Actions.VOLUME_UP ? 5 : -5), 0, 100) });
    fire(action);
  }, { passive: false });
}
