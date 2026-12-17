import { formatTime } from './protocol.js';
import { selectDisplayModel } from './state-store.js';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function statusLabel(status) {
  const map = {
    connected: 'Connected',
    disconnected: 'Disconnected',
    connecting: 'Connecting',
    reconnecting: 'Reconnecting',
    error: 'Error'
  };
  return map[status] || String(status || 'Unknown');
}

function statusTone(status) {
  if (status === 'connected') return 'good';
  if (status === 'connecting' || status === 'reconnecting') return 'warn';
  return 'bad';
}

export function renderDevice(root, state) {
  const model = selectDisplayModel(state);
  const title = model.title || 'Nothing playing';
  const artist = model.artist || '—';
  const album = model.album || '—';
  const duration = model.durationSeconds || 0;
  const position = Math.min(model.positionSeconds || 0, duration || (model.positionSeconds || 0));
  const progress = duration > 0 ? Math.min(100, Math.max(0, (position / duration) * 100)) : 0;
  const playing = model.playbackState === 'PLAYING';
  const art = model.artworkUrl || '';
  const volume = Math.max(0, Math.min(100, Math.round(Number.isFinite(model.volume) ? model.volume : 0)));
  const wifi = model.networkAvailable && (model.wsConnection === 'connected' || model.serverConnection === 'connected');
  const connLabel = wifi ? 'Connected' : 'Offline';
  const connClass = wifi ? 'is-online' : 'is-offline';

  const ack = state.lastCommandAck;
  const ackLabel = !state.lastCommand
    ? 'No command sent yet'
    : !ack
      ? 'Sent · waiting for confirmation'
      : (ack.action !== state.lastCommand ? 'Sent · confirmation pending' : (ack.ok ? 'Confirmed in browser' : `Failed: ${ack.error || 'unknown error'}`));
  const ackTone = !state.lastCommand ? '' : (!ack || ack.action !== state.lastCommand ? 'warn' : (ack.ok ? 'good' : 'bad'));
  const tabTitle = state.controlledTab?.title || (state.bridgeConnected ? 'Auto-detected tab' : 'No tab connected');

  root.innerHTML = `
    <div class="device">
      <div class="device-screen hero-screen" data-testid="device-screen">
        <div class="device-top">
          <div style="display:flex; align-items:center; gap:10px; min-width:0;">
            <span class="device-label">Pixel Pod</span>
            <span class="mode-pill ${connClass === 'is-online' ? 'good' : 'warn'}" data-testid="mode-pill"><span class="dot"></span>${state.provider === 'youtube-music-bridge' ? 'Mac test mode' : 'Local mode'}</span>
          </div>
          <span class="status-pill ${connClass}" aria-label="Wi-Fi ${connLabel.toLowerCase()}" data-testid="wifi-indicator">
            <span class="status-dot" aria-hidden="true"></span>${connLabel}
          </span>
        </div>

        <div class="now-playing now-playing-hero">
          <div class="artwork artwork-hero">
            ${art ? `<img src="${escapeHtml(art)}" alt="Album artwork for ${escapeHtml(album)}" data-testid="artwork"/>` : `<div class="artwork-empty" data-testid="artwork"><span>No artwork</span></div>`}
          </div>
          <div class="track-meta">
            <p class="eyebrow" style="margin-bottom:10px;">Now playing</p>
            <p class="track-title hero-title" data-testid="song-title">${escapeHtml(title)}</p>
            <p class="track-artist hero-artist" data-testid="song-artist">${escapeHtml(artist)}</p>
            <p class="track-album">${escapeHtml(album)}</p>
            <div class="hero-meta">
              <span class="meta-chip ${playing ? 'good' : ''}">${playing ? 'Playing' : 'Paused'}</span>
              <span class="meta-chip">Tab ${volume}%</span>
              <span class="meta-chip meta-chip-muted" title="${escapeHtml(tabTitle)}">${escapeHtml(tabTitle)}</span>
            </div>
          </div>
        </div>

        <div class="progress">
          <div class="progress-time">
            <span data-testid="time-current">${formatTime(position)}</span>
            <span data-testid="time-total">${formatTime(duration)}</span>
          </div>
          <div class="progress-track" role="progressbar" aria-label="Playback progress" aria-valuemin="0" aria-valuemax="${duration}" aria-valuenow="${Math.floor(position)}">
            <div class="progress-fill" style="width:${progress}%"></div>
          </div>
        </div>
      </div>

      <div class="transport transport-hero" aria-label="Playback controls">
        <button class="icon-btn" data-action="PREVIOUS" aria-label="Previous" data-testid="btn-previous">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6h2v12H6zM20 6l-9 6 9 6z"/></svg>
        </button>
        <button class="icon-btn icon-btn-primary" data-action="TOGGLE_PLAY" aria-label="${playing ? 'Pause' : 'Play'}" data-testid="btn-play">
          ${playing
            ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 6h3v12H7zM14 6h3v12h-3z"/></svg>'
            : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5l11 7-11 7z"/></svg>'}
        </button>
        <button class="icon-btn" data-action="NEXT" aria-label="Next" data-testid="btn-next">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 6h2v12h-2zM4 6l9 6-9 6z"/></svg>
        </button>
        <div class="transport-divider"></div>
        <button class="btn" data-action="VOLUME_DOWN" aria-label="Volume down" data-testid="btn-vol-down">−</button>
        <div class="volume-readout">
          <span class="volume-label">Tab volume</span>
          <span class="volume-value" data-testid="volume-value">${volume}</span>
        </div>
        <button class="btn" data-action="VOLUME_UP" aria-label="Volume up" data-testid="btn-vol-up">+</button>
      </div>

      <div class="command-confirm">
        <div>
          <span class="card-label">Command</span>
          <div class="command-confirm-main">${escapeHtml(state.lastCommand || 'None')}</div>
        </div>
        <div class="command-confirm-status ${ackTone}">
          <span class="status-dot" aria-hidden="true"></span>
          <span>${escapeHtml(ackLabel)}</span>
        </div>
      </div>
      <div class="log-msg" style="margin-top:10px;">Controls the active YouTube Music tab only. System volume is not changed.</div>
    </div>
  `;
}

export function renderDashboard(root, state) {
  const np = state.nowPlaying || {};
  const song = np.song || {};
  const logs = state.logs || [];
  const commandLog = logs.filter((e) => e.kind === 'command' || e.kind === 'action').slice(-50).reverse();
  const protocolLog = logs.filter((e) => e.kind !== 'command' && e.kind !== 'action').slice(-50).reverse();
  const lastCommand = state.lastCommand || (commandLog[0] ? commandLog[0].message : 'None');
  const advancedOpen = root.querySelector('details[data-advanced]')?.open === true;
  const logLists = [...root.querySelectorAll('.log-list')];
  const logScroll = logLists.map((el) => el.scrollTop);

  const bridgeNeeded = state.provider === 'youtube-music-bridge';
  const bridgeOk = !bridgeNeeded || state.bridgeConnected;
  const overallReady = bridgeOk && state.serverConnection === 'connected';
  root.innerHTML = `
    <div class="dashboard">
      <div class="card setup-card" style="grid-column:1/-1;">
        <div style="display:flex; justify-content:space-between; gap:16px; align-items:flex-start; flex-wrap:wrap;">
          <div>
            <span class="card-label">Setup</span>
            <div style="font-size:22px; font-weight:600; letter-spacing:-0.01em; margin-top:4px;">Get Pixel Pod ready</div>
            <div class="log-msg" style="margin-top:6px;">Mac test mode uses this companion. Product mode will use the Pixel Pod device.</div>
          </div>
          <span class="setup-pill ${overallReady && song.title ? 'is-ready' : ''}">${overallReady && song.title ? 'Ready' : 'Setup needed'}</span>
        </div>
        <div class="setup-steps-grid" style="margin-top:16px;">
          <div class="setup-step">
            <div class="setup-step-num ${state.serverConnection === 'connected' ? 'ok' : ''}">1</div>
            <div>
              <div class="setup-step-title">Companion</div>
              <div class="setup-step-text"><strong>${statusLabel(state.serverConnection)}</strong><span style="color:var(--muted)"> · ${state.serverConnection === 'connected' ? 'running locally' : 'run <code>Start Pixel Pod.command</code>'}</span></div>
            </div>
          </div>
          <div class="setup-step">
            <div class="setup-step-num ${bridgeOk ? 'ok' : ''}">2</div>
            <div>
              <div class="setup-step-title">Browser bridge</div>
              <div class="setup-step-text"><strong>${bridgeNeeded ? (state.bridgeConnected ? 'Connected' : 'Not connected') : 'Not needed'}</strong>${bridgeNeeded && !state.bridgeConnected ? '<span style="color:var(--muted)"> · load extension, then open YouTube Music</span>' : ''}</div>
            </div>
          </div>
          <div class="setup-step">
            <div class="setup-step-num ${song.title ? 'ok' : ''}">3</div>
            <div>
              <div class="setup-step-title">Music</div>
              <div class="setup-step-text"><strong>${escapeHtml(song.title || (bridgeNeeded ? 'Waiting for YouTube Music' : 'Waiting'))}</strong>${song.artist ? `<span style="color:var(--muted)"> · ${escapeHtml(song.artist)}</span>` : ''}</div>
            </div>
          </div>
        </div>
        <div class="controls" style="margin-top:14px; padding-top:0;">
          <a class="btn btn-primary" href="https://music.youtube.com/" target="_blank" rel="noreferrer">Open YouTube Music</a>
          <button class="btn" type="button" data-copy-text="Open chrome://extensions, turn on Developer mode, click Load unpacked, then select the browser-extension folder from Pixel Companion." onclick="navigator.clipboard && navigator.clipboard.writeText(this.dataset.copyText); this.textContent='Install steps copied'; setTimeout(()=>this.textContent='Copy extension install steps',1400);">Copy extension install steps</button>
        </div>
      </div>

      <div class="cards">
        <div class="card">
          <span class="card-label">Connection health</span>
          <span class="card-value ${overallReady ? 'good' : (state.serverConnection === 'connected' ? 'warn' : 'bad')}">${overallReady ? 'Ready' : (state.serverConnection === 'connected' ? 'Waiting for bridge' : 'Not ready')}</span>
          <div class="log-msg" style="margin-top:6px;">Companion · Bridge · YouTube tab</div>
        </div>
        <div class="card">
          <span class="card-label">Companion</span>
          <span class="card-value ${statusTone(state.serverConnection)}" data-testid="status-server">${statusLabel(state.serverConnection)}</span>
          <div class="log-msg" style="margin-top:6px;">Local Java service</div>
        </div>
        <div class="card">
          <span class="card-label">Browser bridge</span>
          <span class="card-value ${state.provider === 'youtube-music-bridge' ? (state.bridgeConnected ? 'good' : 'bad') : ''}">${state.provider === 'youtube-music-bridge' ? (state.bridgeConnected ? 'Connected' : 'Disconnected') : 'Not used'}</span>
          <div class="log-msg" style="margin-top:6px;">${bridgeNeeded ? 'Chrome extension WebSocket' : 'Simulated mode'}</div>
        </div>
        <div class="card">
          <span class="card-label">Active YouTube tab</span>
          <span class="card-value">${escapeHtml(state.controlledTab?.title || (state.bridgeConnected ? 'Auto (detected)' : '—'))}</span>
          <div class="log-msg" style="margin-top:6px;">${state.controlledTab ? (state.controlledTab.auto ? 'Auto-selected' : 'Selected in extension popup') : 'If multiple tabs are open, choose one in the extension popup.'}</div>
        </div>
        <div class="card">
          <span class="card-label">Last command</span>
          <span class="card-value mono" data-testid="info-last-command">${escapeHtml(lastCommand || 'None')}</span>
          <div class="log-msg" style="margin-top:6px;">${state.lastCommandAck ? (state.lastCommandAck.ok ? `Confirmed: ${escapeHtml(state.lastCommandAck.action || 'command')}` : `Failed: ${escapeHtml(state.lastCommandAck.error || state.lastCommandAck.action || 'command')}`) : 'No confirmation yet'}</div>
        </div>
        <div class="card">
          <span class="card-label">Playback</span>
          <span class="card-value" data-testid="info-playback">${escapeHtml(np.playbackState || 'PAUSED')}</span>
          <div class="log-msg" style="margin-top:6px;">Tab volume ${Math.round(Number.isFinite(np.volume) ? np.volume : 0)}% · affects YouTube Music only</div>
        </div>
      </div>

      <details class="card" data-advanced style="grid-column:1/-1;" ${advancedOpen ? 'open' : ''}>
        <summary style="cursor:pointer; font-size:13px; font-weight:600; color:var(--muted);">Advanced details</summary>
        <div style="margin-top:14px;">
      <div class="cards">
        <div class="card">
          <span class="card-label">WebSocket</span>
          <span class="card-value ${statusTone(state.wsConnection)}" data-testid="status-ws">${statusLabel(state.wsConnection)}</span>
        </div>
        <div class="card">
          <span class="card-label">Pixel Pod (sim/device)</span>
          <span class="card-value ${statusTone(state.simulatedDeviceConnection)}" data-testid="status-device">${statusLabel(state.simulatedDeviceConnection)}</span>
        </div>
        <div class="card">
          <span class="card-label">Mode</span>
          <span class="card-value mono">${escapeHtml(state.provider || 'unknown')}</span>
        </div>
        <div class="card">
          <span class="card-label">Song</span>
          <span class="card-value" data-testid="info-song">${escapeHtml(song.title || 'None')}</span>
        </div>
        <div class="card">
          <span class="card-label">Tab volume</span>
          <span class="card-value" data-testid="info-volume">${Math.round(Number.isFinite(np.volume) ? np.volume : 0)}%</span>
        </div>
        <div class="card">
          <span class="card-label">Network</span>
          <span class="card-value">${state.networkAvailable ? 'Available' : 'Disconnected'}</span>
        </div>
      </div>

      <div class="controls">
        <button class="btn" data-dash-action="toggle-network" data-testid="dash-toggle-network">${state.networkAvailable ? 'Simulate network off' : 'Restore network'}</button>
        <button class="btn" data-dash-action="drop-ws" data-testid="dash-drop-ws">Disconnect WS</button>
        <button class="btn" data-dash-action="clear-log" data-testid="dash-clear-log">Clear log</button>
      </div>

      <div class="log-grid">
        <div class="log-panel">
          <div class="log-head">Commands</div>
          <ul class="log-list" data-testid="log-list" aria-live="polite">
            ${commandLog.length === 0 ? '<li class="log-empty">No commands yet.</li>' : commandLog.map(renderLog).join('')}
          </ul>
        </div>
        <div class="log-panel">
          <div class="log-head">Protocol / state</div>
          <ul class="log-list" aria-live="polite">
            ${protocolLog.length === 0 ? '<li class="log-empty">No messages yet.</li>' : protocolLog.map(renderLog).join('')}
          </ul>
        </div>
      </div>
        </div>
      </details>
    </div>
  `;
}

function renderLog(entry) {
  const time = formatLogTime(entry.at);
  return `
    <li class="log-item">
      <div class="log-meta">
        <span class="log-time">${escapeHtml(time)}</span>
        <span class="log-kind">${escapeHtml(entry.level || entry.kind || 'info')}</span>
      </div>
      <div class="log-msg ${entry.kind === 'ws' || entry.kind === 'http' ? 'mono' : ''}">${escapeHtml(entry.message || '')}</div>
    </li>
  `;
}

export function restoreDashboardState(root, scrollPositions) {
  const lists = [...root.querySelectorAll('.log-list')];
  lists.forEach((el, i) => { if (typeof scrollPositions[i] === 'number') el.scrollTop = scrollPositions[i]; });
}

function formatLogTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function bindDeviceControls(root, onCommand) {
  root.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-action');
    if (action) onCommand(action);
  });
}

export function bindDashboardControls(root, handlers) {
  root.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-dash-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-dash-action');
    if (action === 'toggle-network') handlers.onToggleNetwork();
    if (action === 'drop-ws') handlers.onDropWebSocket();
    if (action === 'clear-log') handlers.onClearLog();
  });
}

export function bindKeyboard(doc, onCommand) {
  const handler = (event) => {
    if (event.defaultPrevented) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const tag = (event.target && event.target.tagName) ? event.target.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || event.target.isContentEditable) return;
    const map = {
      ArrowLeft: 'PREVIOUS',
      ArrowRight: 'NEXT',
      ArrowUp: 'VOLUME_UP',
      ArrowDown: 'VOLUME_DOWN',
      ' ': 'TOGGLE_PLAY',
      Spacebar: 'TOGGLE_PLAY'
    };
    const action = map[event.key];
    if (!action) return;
    event.preventDefault();
    onCommand(action);
  };
  doc.addEventListener('keydown', handler);
  return () => doc.removeEventListener('keydown', handler);
}
