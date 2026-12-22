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
  const wifiState = appState.networkAvailable === true
    ? 'on'
    : (appState.serverConnection === 'connecting' || appState.wsConnection === 'connecting' ? 'connecting' : 'off');
  const bridgeState = !bridgeRequired
    ? 'na'
    : (appState.bridgeConnected
      ? 'on'
      : (wifiState === 'on' ? 'connecting' : 'off'));
  const studioConnected = appState.wsConnection === 'connected'
    || appState.serverConnection === 'connected'
    || Boolean(appState.device && appState.device.state === 'CONNECTED');
  const studioConnecting = !studioConnected
    && (appState.wsConnection === 'connecting' || appState.serverConnection === 'connecting');
  const studioState = studioConnected ? 'on' : (studioConnecting ? 'connecting' : 'off');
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
  const viewMode = podState.viewMode === 'raw' ? 'raw' : 'scaled2x';
  const stateLabel = !ready ? 'WAITING'
    : (bridgeRequired && !appState.bridgeConnected ? 'NO BRIDGE'
    : (song.title ? (playing ? 'PLAYING' : 'PAUSED') : 'READY'));
  const volumeOverlay = Number.isFinite(podState.volumeOverlayUntil) && podState.volumeOverlayUntil > Date.now();
  return { ready, playing, title, artist, artwork, duration, position, progress, posText, durText, volume, volumeOverlay, displayMode, viewMode, stateLabel, wifiState, bridgeState, studioState };
}

function marqueeMarkup(title, modifier) {
  return `<div class="pod-title-line ${modifier}" data-pod="title-line"><div class="pod-title-track"><span class="pod-title-text">${esc(title)}</span><span class="pod-title-text pod-title-copy" aria-hidden="true">${esc(title)}</span></div></div>`;
}

function artistMarqueeMarkup(artist) {
  return `<div class="pod-artist-line" data-pod="artist-line"><div class="pod-artist-track"><span class="pod-artist-text">${esc(artist)}</span><span class="pod-artist-text pod-artist-copy" aria-hidden="true">${esc(artist)}</span></div></div>`;
}

function equalizerMarkup(playing) {
  return `<span class="pod-eq ${playing ? 'is-playing' : ''}" aria-hidden="true"><i></i><i></i><i></i></span>`;
}

function readableState(state) {
  return state === 'on' ? 'connected' : state === 'connecting' ? 'connecting' : state === 'na' ? 'not used' : 'disconnected';
}

function connectionIconMarkup(kind, state, label) {
  const shape = {
    wifi: '<path d="M1 3.1Q5 -0.2 9 3.1M2.4 4.7Q5 2.2 7.6 4.7M4 6.1 5 7.1 6 6.1" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/>',
    bridge: '<path d="M1 4h2M7 4h2" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/><circle cx="3.7" cy="4" r="1.7" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="6.3" cy="4" r="1.7" fill="none" stroke="currentColor" stroke-width="1.2"/>',
    studio: '<rect x="1" y="1" width="8" height="5" rx="1" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M3.5 7h3" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>'
  }[kind];
  return `<span class="pod-icon pod-icon-${kind} is-${state}" role="img" aria-label="${esc(label)}"><svg viewBox="0 0 10 8" width="10" height="8" aria-hidden="true">${shape}</svg></span>`;
}

function connectionIconsMarkup(vm, modifier = '') {
  const states = { wifi: vm.wifiState, bridge: vm.bridgeState, studio: vm.studioState };
  const icons = Object.entries(states)
    .map(([kind, state]) => connectionIconMarkup(kind, state, `${kind} ${readableState(state)}`))
    .join('');
  const summary = Object.entries(states)
    .map(([kind, state]) => `${kind} ${readableState(state)}`)
    .join(', ');
  return `<span class="pod-icons ${modifier}" data-pod="icons" role="group" aria-label="${esc(summary)}">${icons}</span>`;
}

export function createVirtualPod(initial = {}) {
  let state = {
    volumePreview: null,
    displayMode: 'st7735',
    viewMode: 'scaled2x',
    lastAction: 'None',
    lastActionAt: 0,
    volumeOverlayUntil: 0,
    ...initial
  };
  let overlayTimer = null;
  const listeners = new Set();
  const emit = () => { for (const fn of listeners) fn(getState()); };
  const getState = () => ({ ...state });
  const set = (patch) => {
    state = { ...state, ...patch };
    if (Object.prototype.hasOwnProperty.call(patch, 'volumeOverlayUntil')) {
      if (overlayTimer) { clearTimeout(overlayTimer); overlayTimer = null; }
      const delay = Number(state.volumeOverlayUntil) - Date.now();
      if (delay > 0) {
        overlayTimer = setTimeout(() => {
          overlayTimer = null;
          if (Date.now() >= state.volumeOverlayUntil) emit();
        }, delay + 20);
      }
    }
    emit();
  };
  const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
  const press = (action) => {
    const now = Date.now();
    const patch = { lastAction: action, lastActionAt: now };
    if (action === Actions.VOLUME_UP) {
      patch.volumePreview = clamp((Number.isFinite(state.volumePreview) ? state.volumePreview : 0) + 5, 0, 100);
      patch.volumeOverlayUntil = now + 1200;
    } else if (action === Actions.VOLUME_DOWN) {
      patch.volumePreview = clamp((Number.isFinite(state.volumePreview) ? state.volumePreview : 0) - 5, 0, 100);
      patch.volumeOverlayUntil = now + 1200;
    }
    set(patch);
    return action;
  };
  return { getState, set, subscribe, press };
}

export function renderVirtualPod(root, appState, podState) {
  const vm = viewModel(appState, podState);
  const isTft = vm.displayMode === 'st7735';
  const raw = vm.viewMode === 'raw';
  const scaled = vm.viewMode === 'scaled2x';
  const volumeOverlay = `
        <div class="pod-volume-overlay ${vm.volumeOverlay ? 'is-visible' : ''}" data-pod="volume-overlay" aria-hidden="${vm.volumeOverlay ? 'false' : 'true'}">
          <span class="pod-volume-overlay-label">VOL</span>
          <div class="pod-volume-track"><div class="pod-volume-fill" data-pod="volume-fill" style="width:${vm.volume}%"></div></div>
          <span class="pod-volume-overlay-value" data-pod="volume-value">${vm.volume}%</span>
        </div>`;
  const screenMarkup = isTft
    ? `
        <div class="pod-tft-art">
          ${vm.artwork
            ? `<img class="pod-tft-art-img" src="${esc(vm.artwork)}" alt="" aria-hidden="true">`
            : '<span class="pod-tft-art-empty">NO ART</span>'}
        </div>
        ${marqueeMarkup(vm.title, 'pod-tft-title')}
        <div class="pod-tft-artist-row">
          ${artistMarqueeMarkup(vm.artist)}
          ${equalizerMarkup(vm.playing)}
        </div>
        <div class="pod-times pod-tft-times" data-pod="times"><span data-pod="pos">${esc(vm.posText)}</span><span data-pod="duration">${esc(vm.durText)}</span></div>
        <div class="pod-progress pod-tft-progress"><div class="pod-progress-fill" style="width:${vm.progress}%"></div></div>
        ${volumeOverlay}
      `
    : `
        <div class="pod-oled-art"><span>ART</span></div>
        ${marqueeMarkup(vm.title, 'pod-oled-title')}
        <div class="pod-oled-artist-row">
          ${artistMarqueeMarkup(vm.artist)}
          ${equalizerMarkup(vm.playing)}
        </div>
        <div class="pod-times pod-oled-times" data-pod="times"><span data-pod="pos">${esc(vm.posText)}</span><span data-pod="duration">${esc(vm.durText)}</span></div>
        <div class="pod-progress pod-oled-progress"><div class="pod-progress-fill" style="width:${vm.progress}%"></div></div>
        ${volumeOverlay}
      `;

  root.innerHTML = `
    <div class="virtual-pod">
      <div class="virtual-pod-head">
        <div>
          <span class="summary-label">Hardware simulation</span>
          <div class="virtual-pod-title">Pixel Pod</div>
        </div>
        <div class="virtual-pod-head-meta">
          ${connectionIconsMarkup(vm, 'pod-icons-card')}
          <span class="virtual-pod-status ${vm.ready ? 'good' : ''}" data-pod="state">${esc(vm.stateLabel)}</span>
        </div>
      </div>

      <div class="pod-display-picker" role="group" aria-label="Display simulation">
        <button class="pod-display-btn ${isTft ? 'is-active' : ''}" type="button" data-vpod-display="st7735" aria-pressed="${isTft}">TFT 128×160</button>
        <button class="pod-display-btn ${!isTft ? 'is-active' : ''}" type="button" data-vpod-display="ssd1306" aria-pressed="${!isTft}">OLED 64×128</button>
        <span class="pod-picker-sep" aria-hidden="true"></span>
        <button class="pod-display-btn ${scaled ? 'is-active' : ''}" type="button" data-vpod-view="scaled2x" aria-pressed="${scaled}">Scaled 2x</button>
        <button class="pod-display-btn ${raw ? 'is-active' : ''}" type="button" data-vpod-view="raw" aria-pressed="${raw}">Raw 1:1</button>
      </div>

      <div class="pod-preview ${raw ? 'is-raw' : 'is-scaled2x'}">
        <div class="pod-screen ${isTft ? 'pod-screen-tft' : 'pod-screen-oled'}" data-testid="virtual-oled" data-display="${vm.displayMode}">
          <div class="pod-screen-top">
            <span class="pod-brand">POD</span>
            <span class="pod-screen-meta">
              <span class="pod-screen-state" data-pod="screen-state">${esc(vm.stateLabel)}</span>
              ${connectionIconsMarkup(vm, 'pod-icons-screen')}
            </span>
          </div>
          ${screenMarkup}
        </div>
      </div>

      <div class="pod-hardware" aria-label="Simulated hardware controls">
        <button class="hw-btn" type="button" data-vpod="prev">PREV</button>
        <button class="hw-btn hw-btn-volume" type="button" data-vpod="volume-down" aria-label="Volume down">VOL−</button>
        <button class="hw-btn hw-btn-main" type="button" data-vpod="play" aria-label="${vm.playing ? 'Pause' : 'Play'}" data-pod="play">${vm.playing ? 'PAUSE' : 'PLAY'}</button>
        <button class="hw-btn hw-btn-volume" type="button" data-vpod="volume-up" aria-label="Volume up">VOL+</button>
        <button class="hw-btn" type="button" data-vpod="next">NEXT</button>
        <button class="hw-btn hw-btn-encoder" type="button" data-vpod="encoder-press" aria-label="Encoder press (play/pause)">ENC <small>press</small></button>
      </div>
    </div>
  `;
}

export function patchVirtualPod(root, appState, podState) {
  if (!root || typeof root.querySelector !== 'function' || typeof root.querySelectorAll !== 'function') return;
  const vm = viewModel(appState, podState);
  const setText = (selector, text) => {
    const el = root.querySelector(selector);
    if (el) el.textContent = text;
  };
  setText('[data-pod="state"]', vm.stateLabel);
  setText('[data-pod="screen-state"]', vm.stateLabel);
  setText('[data-pod="pos"]', vm.posText);
  setText('[data-pod="duration"]', vm.durText);
  const progress = root.querySelector('.pod-progress-fill');
  if (progress) progress.style.width = `${vm.progress}%`;
  root.querySelectorAll('[data-pod="volume-fill"]').forEach((el) => { el.style.width = `${vm.volume}%`; });
  const volumeValue = root.querySelector('[data-pod="volume-value"]');
  if (volumeValue) volumeValue.textContent = `${vm.volume}%`;
  const overlay = root.querySelector('[data-pod="volume-overlay"]');
  if (overlay) {
    overlay.classList.toggle('is-visible', vm.volumeOverlay);
    overlay.setAttribute('aria-hidden', vm.volumeOverlay ? 'false' : 'true');
  }
  const play = root.querySelector('[data-pod="play"]');
  if (play) {
    play.textContent = vm.playing ? 'PAUSE' : 'PLAY';
    play.setAttribute('aria-label', vm.playing ? 'Pause' : 'Play');
  }
  root.querySelectorAll('[data-pod="icons"]').forEach((icons) => {
    const states = { wifi: vm.wifiState, bridge: vm.bridgeState, studio: vm.studioState };
    icons.setAttribute('aria-label', Object.entries(states).map(([kind, state]) => `${kind} ${readableState(state)}`).join(', '));
    Object.entries(states).forEach(([kind, state]) => {
      const icon = icons.querySelector(`.pod-icon-${kind}`);
      if (!icon) return;
      icon.className = `pod-icon pod-icon-${kind} is-${state}`;
      icon.setAttribute('aria-label', `${kind} ${readableState(state)}`);
    });
  });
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
    const view = e.target.closest('[data-vpod-view]');
    if (view) {
      const mode = view.getAttribute('data-vpod-view');
      pod.set({ viewMode: mode === 'raw' ? 'raw' : 'scaled2x' });
      return;
    }
    const btn = e.target.closest('[data-vpod]');
    if (!btn) return;
    const key = btn.getAttribute('data-vpod');
    if (key === 'prev') fire(Actions.PREVIOUS);
    else if (key === 'volume-down') fire(Actions.VOLUME_DOWN);
    else if (key === 'play') fire(Actions.TOGGLE_PLAY);
    else if (key === 'volume-up') fire(Actions.VOLUME_UP);
    else if (key === 'next') fire(Actions.NEXT);
    else if (key === 'encoder-press') fire(Actions.TOGGLE_PLAY);
  });
}
