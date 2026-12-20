import { Actions } from './protocol.js';

const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

function esc(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function short(text, max = 24) {
  const s = String(text || '');
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

export function createVirtualPod(initial = {}) {
  let state = {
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
  const volume = Math.round(clamp(Number.isFinite(podState.volumePreview) ? podState.volumePreview : (Number.isFinite(np.volume) ? np.volume : 0), 0, 100));
  const playing = np.playbackState === 'PLAYING';
  const title = song.title || (ready ? 'Waiting for track' : 'Not ready');
  const artist = song.artist || (bridgeRequired && !appState.bridgeConnected ? 'Open YouTube Music' : 'Open music source');
  const artwork = typeof song.artworkUrl === 'string' ? song.artworkUrl.trim() : '';
  const duration = Number.isFinite(song.durationSeconds) ? song.durationSeconds : 0;
  const position = Math.min(Number.isFinite(np.positionSeconds) ? np.positionSeconds : 0, duration || (Number.isFinite(np.positionSeconds) ? np.positionSeconds : 0));
  const progress = duration > 0 ? Math.min(100, Math.max(0, (position / duration) * 100)) : 0;
  const posText = `${Math.floor(position / 60)}:${String(Math.floor(position % 60)).padStart(2, '0')}`;
  const durText = `${Math.floor(duration / 60)}:${String(Math.floor(duration % 60)).padStart(2, '0')}`;

  const stateLabel = !ready ? 'WAITING'
    : (bridgeRequired && !appState.bridgeConnected ? 'NO BRIDGE'
    : (song.title ? (playing ? 'PLAYING' : 'PAUSED') : 'READY'));

  root.innerHTML = `
    <div class="virtual-pod">
      <div class="virtual-pod-head">
        <div>
          <span class="summary-label">Hardware simulation</span>
          <div class="virtual-pod-title">Pixel Pod</div>
        </div>
        <span class="virtual-pod-status ${ready ? 'good' : ''}">${esc(stateLabel)}</span>
      </div>

      <div class="pod-screen" data-testid="virtual-oled">
        <div class="pod-screen-top">
          <span>Pixel Pod</span>
          <span>${esc(stateLabel)}</span>
        </div>
        <div class="pod-track">
          ${artwork
            ? `<img class="pod-art" src="${esc(artwork)}" alt="" aria-hidden="true">`
            : '<div class="pod-art pod-art-empty" aria-hidden="true">No art</div>'}
          <div class="pod-track-copy">
            <div class="pod-title">${esc(short(title))}</div>
            <div class="pod-artist">${esc(short(artist, 26))}</div>
          </div>
        </div>
        <div class="pod-times"><span>${esc(posText)}</span><span>${esc(durText)}</span></div>
        <div class="pod-progress"><div class="pod-progress-fill" style="width:${progress}%"></div></div>
        <div class="pod-volume">
          <span>VOL</span>
          <div class="pod-volume-track"><div class="pod-volume-fill" style="width:${volume}%"></div></div>
          <span>${volume}%</span>
        </div>
      </div>

      <div class="pod-hardware" aria-label="Simulated hardware controls">
        <button class="hw-btn" type="button" data-vpod="prev">PREV</button>
        <button class="hw-btn hw-btn-main" type="button" data-vpod="play" aria-label="${playing ? 'Pause' : 'Play'}">${playing ? 'PAUSE' : 'PLAY'}</button>
        <button class="hw-btn" type="button" data-vpod="next">NEXT</button>
        <button class="hw-btn hw-btn-encoder" type="button" data-vpod="encoder-press" aria-label="Encoder press (play/pause)">ENC <small>press</small></button>
      </div>
    </div>
  `;
}

export function bindVirtualPod(root, pod, onCommand) {
  const fire = (action) => {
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
    else if (key === 'encoder-press') fire(Actions.TOGGLE_PLAY);
  });
  root.addEventListener('wheel', (e) => {
    if (!e.target.closest('.pod-screen') && !e.target.closest('.hw-btn-encoder')) return;
    e.preventDefault();
    const action = e.deltaY < 0 ? Actions.VOLUME_UP : Actions.VOLUME_DOWN;
    const current = pod.getState().volumePreview;
    const base = Number.isFinite(current) ? current : 50;
    pod.set({ volumePreview: clamp(base + (action === Actions.VOLUME_UP ? 5 : -5), 0, 100) });
    fire(action);
  }, { passive: false });
}
