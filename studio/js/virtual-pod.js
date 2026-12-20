import { Actions } from './protocol.js';

const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

function esc(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function short(text, max = 24) {
  const s = String(text || '');
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

function viewModel(appState, podState) {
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
  const displayMode = podState.displayMode === 'ssd1306' ? 'ssd1306' : 'st7735';
  const stateLabel = !ready ? 'WAITING'
    : (bridgeRequired && !appState.bridgeConnected ? 'NO BRIDGE'
    : (song.title ? (playing ? 'PLAYING' : 'PAUSED') : 'READY'));
  return { ready, playing, title, artist, artwork, duration, position, progress, posText, durText, volume, displayMode, stateLabel };
}

function marqueeMarkup(title, modifier) {
  return `<div class="pod-title-line ${modifier}" data-pod="title-line"><div class="pod-title-track"><span class="pod-title-text">${esc(title)}</span><span class="pod-title-text pod-title-copy" aria-hidden="true">${esc(title)}</span></div></div>`;
}

function equalizerMarkup() {
  return '<span class="pod-eq" aria-hidden="true"><i></i><i></i><i></i></span>';
}

export function createVirtualPod(initial = {}) {
  let state = {
    volumePreview: null,
    displayMode: 'st7735',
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
  const vm = viewModel(appState, podState);
  const isTft = vm.displayMode === 'st7735';
  const screenMarkup = isTft
    ? `
        <div class="pod-tft-art">
          ${vm.artwork
            ? `<img class="pod-tft-art-img" src="${esc(vm.artwork)}" alt="" aria-hidden="true">`
            : '<span class="pod-tft-art-empty">NO ART</span>'}
        </div>
        ${marqueeMarkup(vm.title, 'pod-tft-title')}
        <div class="pod-tft-artist-row">
          <div class="pod-artist-line">${esc(short(vm.artist, 18))}</div>
          ${equalizerMarkup()}
        </div>
        <div class="pod-times pod-tft-times" data-pod="times"><span data-pod="pos">${esc(vm.posText)}</span><span data-pod="duration">${esc(vm.durText)}</span></div>
        <div class="pod-progress pod-tft-progress"><div class="pod-progress-fill" style="width:${vm.progress}%"></div></div>
        <div class="pod-volume pod-tft-volume"><span>VOL</span><div class="pod-volume-track"><div class="pod-volume-fill" style="width:${vm.volume}%"></div></div><span data-pod="volume">${vm.volume}%</span></div>
      `
    : `
        <div class="pod-oled-art"><span>ART</span></div>
        ${marqueeMarkup(vm.title, 'pod-oled-title')}
        <div class="pod-oled-artist-row">
          <div class="pod-artist-line">${esc(short(vm.artist, 9))}</div>
          ${equalizerMarkup()}
        </div>
        <div class="pod-times pod-oled-times" data-pod="times"><span data-pod="pos">${esc(vm.posText)}</span><span data-pod="duration">${esc(vm.durText)}</span></div>
        <div class="pod-progress pod-oled-progress"><div class="pod-progress-fill" style="width:${vm.progress}%"></div></div>
        <div class="pod-volume pod-oled-volume"><span>VOL</span><div class="pod-volume-track"><div class="pod-volume-fill" style="width:${vm.volume}%"></div></div><span data-pod="volume">${vm.volume}%</span></div>
      `;

  root.innerHTML = `
    <div class="virtual-pod">
      <div class="virtual-pod-head">
        <div>
          <span class="summary-label">Hardware simulation</span>
          <div class="virtual-pod-title">Pixel Pod</div>
        </div>
        <span class="virtual-pod-status ${vm.ready ? 'good' : ''}" data-pod="state">${esc(vm.stateLabel)}</span>
      </div>

      <div class="pod-display-picker" role="group" aria-label="Display simulation">
        <button class="pod-display-btn ${isTft ? 'is-active' : ''}" type="button" data-vpod-display="st7735" aria-pressed="${isTft}">TFT 128×160</button>
        <button class="pod-display-btn ${!isTft ? 'is-active' : ''}" type="button" data-vpod-display="ssd1306" aria-pressed="${!isTft}">OLED 64×128</button>
      </div>

      <div class="pod-screen ${isTft ? 'pod-screen-tft' : 'pod-screen-oled'}" data-testid="virtual-oled" data-display="${vm.displayMode}">
        <div class="pod-screen-top"><span>Pixel Pod</span><span data-pod="screen-state">${esc(vm.stateLabel)}</span></div>
        ${screenMarkup}
      </div>

      <div class="pod-hardware" aria-label="Simulated hardware controls">
        <button class="hw-btn" type="button" data-vpod="prev">PREV</button>
        <button class="hw-btn hw-btn-main" type="button" data-vpod="play" aria-label="${vm.playing ? 'Pause' : 'Play'}" data-pod="play">${vm.playing ? 'PAUSE' : 'PLAY'}</button>
        <button class="hw-btn" type="button" data-vpod="next">NEXT</button>
        <button class="hw-btn hw-btn-encoder" type="button" data-vpod="encoder-press" aria-label="Encoder press (play/pause)">ENC <small>press</small></button>
      </div>
    </div>
  `;
}

export function patchVirtualPod(root, appState, podState) {
  if (!root || typeof root.querySelector !== 'function') return;
  const vm = viewModel(appState, podState);
  const setText = (selector, text) => {
    const el = root.querySelector(selector);
    if (el) el.textContent = text;
  };
  setText('[data-pod="state"]', vm.stateLabel);
  setText('[data-pod="screen-state"]', vm.stateLabel);
  setText('[data-pod="pos"]', vm.posText);
  setText('[data-pod="duration"]', vm.durText);
  setText('[data-pod="volume"]', `${vm.volume}%`);
  const progress = root.querySelector('.pod-progress-fill');
  if (progress) progress.style.width = `${vm.progress}%`;
  const volume = root.querySelector('.pod-volume-fill');
  if (volume) volume.style.width = `${vm.volume}%`;
  const play = root.querySelector('[data-pod="play"]');
  if (play) {
    play.textContent = vm.playing ? 'PAUSE' : 'PLAY';
    play.setAttribute('aria-label', vm.playing ? 'Pause' : 'Play');
  }
}

export function bindVirtualPod(root, pod, onCommand) {
  const fire = (action) => {
    pod.press(action);
    return onCommand(action);
  };
  root.addEventListener('click', (e) => {
    const display = e.target.closest('[data-vpod-display]');
    if (display) {
      const mode = display.getAttribute('data-vpod-display');
      pod.set({ displayMode: mode === 'ssd1306' ? 'ssd1306' : 'st7735' });
      return;
    }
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
