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
  const line1 = !podState.power
    ? 'Pixel Pod'
    : podState.setupMode
      ? 'SETUP MODE'
      : (ready ? (playing ? 'Now Playing' : 'Paused') : 'Starting...');
  const line2 = !podState.power
    ? 'Screen off'
    : podState.setupMode
      ? `Wi-Fi: ${podState.wifiName}`
      : short(title, 21);
  const line3 = !podState.power
    ? 'Press power to wake'
    : podState.setupMode
      ? `Open 192.168.4.1`
      : short(artist, 21);
  const line4 = !podState.power
    ? ''
    : podState.setupMode
      ? `Pair: ${short(podState.pairingToken, 16)}`
      : `${playing ? '▶' : '⏸'} ${Math.round(volume)}% ${appState.bridgeConnected || !bridgeRequired ? '●' : '○'}`;

  root.innerHTML = `
    <div class="virtual-pod">
      <div class="virtual-pod-head">
        <div>
          <span class="summary-label">Pixel Pod device</span>
          <div class="virtual-pod-title">Simulated hardware</div>
        </div>
        <span class="virtual-pod-pill ${podState.power ? 'good' : ''}">${podState.power ? 'Power on' : 'Power off'}</span>
      </div>
      <div class="oled-shell" aria-label="Simulated OLED display">
        <div class="oled ${podState.power ? '' : 'is-off'}" data-testid="virtual-oled">
          <div class="oled-row oled-row-top"><span>${esc(line1)}</span><span>${esc(podState.power ? (appState.networkAvailable ? 'WiFi' : 'No net') : '')}</span></div>
          <div class="oled-row oled-row-main">${esc(line2)}</div>
          <div class="oled-row oled-row-sub">${esc(line3)}</div>
          <div class="oled-row oled-row-foot">${esc(line4)}</div>
        </div>
      </div>
      <div class="virtual-controls" aria-label="Simulated physical controls">
        <button class="btn btn-small" type="button" data-vpod="prev">Prev</button>
        <button class="btn btn-small btn-primary" type="button" data-vpod="play">Play/Pause</button>
        <button class="btn btn-small" type="button" data-vpod="next">Next</button>
      </div>
      <div class="virtual-controls virtual-controls-secondary">
        <button class="btn btn-small" type="button" data-vpod="vol-down">Vol -</button>
        <button class="btn btn-small" type="button" data-vpod="encoder-press">Encoder press</button>
        <button class="btn btn-small" type="button" data-vpod="vol-up">Vol +</button>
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
    const oled = e.target.closest('.oled-shell');
    if (!oled || !pod.getState().power) return;
    e.preventDefault();
    const action = e.deltaY < 0 ? Actions.VOLUME_UP : Actions.VOLUME_DOWN;
    const current = pod.getState().volumePreview;
    const base = Number.isFinite(current) ? current : 50;
    pod.set({ volumePreview: clamp(base + (action === Actions.VOLUME_UP ? 5 : -5), 0, 100) });
    fire(action);
  }, { passive: false });
}
