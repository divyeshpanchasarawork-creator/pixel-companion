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
  const artist = model.artist || 'Open YouTube Music to get started';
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

  root.innerHTML = `
    <div class="now">
      <div class="now-surface" data-testid="device-screen">
        <div class="now-top">
          <div class="now-top-left">
            <span class="device-label">Pixel Pod</span>
            <span class="subtle-mode" data-testid="mode-pill">${state.provider === 'esp32-bridge' ? 'Pixel Pod' : (state.provider === 'youtube-music-bridge' ? 'Mac test mode' : 'Local mode')}</span>
          </div>
          <span class="status-pill ${connClass}" aria-label="Wi-Fi ${connLabel.toLowerCase()}" data-testid="wifi-indicator">
            <span class="status-dot" aria-hidden="true"></span>${connLabel}
          </span>
        </div>

        <div class="now-main">
          <div class="artwork ${art ? 'has-image' : 'no-image'}" data-testid="artwork">
            <div class="artwork-empty" ${art ? 'aria-hidden="true"' : ''}>
              <span class="artwork-note">No artwork</span>
            </div>
            ${art ? `<img class="artwork-img" src="${escapeHtml(art)}" alt="Album artwork for ${escapeHtml(album)}" loading="eager" decoding="async" />` : ''}
          </div>
          <div class="track-meta">
            <p class="track-kicker">Now playing</p>
            <div class="track-title-wrap">
              <h3 class="track-title" data-testid="song-title" title="${escapeHtml(title)}">
                <span class="track-title-track">
                  <span class="track-title-text">${escapeHtml(title)}</span>
                  <span class="track-title-text track-title-copy" aria-hidden="true">${escapeHtml(title)}</span>
                </span>
              </h3>
            </div>
            <p class="track-artist" data-testid="song-artist">${escapeHtml(artist)}</p>
            <p class="track-album">${escapeHtml(album !== '—' ? album : (playing || state.lastCommand ? 'YouTube Music' : ''))}</p>
            <div class="track-meta-row">
              <span class="meta-text">${playing ? 'Playing' : 'Paused'}</span>
              <span class="meta-sep" aria-hidden="true">·</span>
              <span class="meta-text">Tab volume ${volume}%</span>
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

        <div class="controls-row" aria-label="Playback controls">
          <div class="transport">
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
          </div>

          <div class="volume-controls" aria-label="Tab volume">
            <span class="volume-label">Volume</span>
            <button class="icon-btn icon-btn-small" data-action="VOLUME_DOWN" aria-label="Volume down" data-testid="btn-vol-down">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 11h14v2H5z"/></svg>
            </button>
            <div class="volume-readout" aria-live="polite">
              <span class="volume-value" data-testid="volume-value">${volume}</span>
              <span class="volume-unit">%</span>
            </div>
            <button class="icon-btn icon-btn-small" data-action="VOLUME_UP" aria-label="Volume up" data-testid="btn-vol-up">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5h2v14h-2zM5 11h14v2H5z"/></svg>
            </button>
          </div>
        </div>
      </div>
      <p class="fine-print">Controls the active YouTube Music tab only. System volume is not changed.</p>
    </div>
  `;
}

function getConnectionModel(state) {
  const np = state.nowPlaying || {};
  const song = np.song || {};
  const bridgeNeeded = state.provider === 'youtube-music-bridge' || state.provider === 'esp32-bridge';
  const bridgeOk = !bridgeNeeded || state.bridgeConnected;
  const overallReady = bridgeOk && state.serverConnection === 'connected';
  const overallLabel = overallReady ? 'Ready' : (state.serverConnection === 'connected' ? 'Waiting for bridge' : 'Not ready');
  const overallTone = overallReady ? 'good' : (state.serverConnection === 'connected' ? 'warn' : 'bad');
  const tabLabel = state.controlledTab?.title || (state.bridgeConnected ? 'Auto-detected YouTube Music tab' : 'No active tab');
  return { np, song, bridgeNeeded, bridgeOk, overallReady, overallLabel, overallTone, tabLabel };
}

export function renderDashboard(root, state) {
  const { np, song, bridgeNeeded, bridgeOk, overallReady, overallLabel, overallTone, tabLabel } = getConnectionModel(state);

  root.innerHTML = `
    <div class="connection">
      <div class="connection-summary">
        <div>
          <span class="summary-label">Overall</span>
          <div class="summary-value ${overallTone}">${overallLabel}</div>
        </div>
        <div class="summary-note">${overallReady ? 'Pixel Pod is ready to control music.' : 'Complete setup to start controlling YouTube Music.'}</div>
      </div>

      <div class="status-list" aria-label="Connection status">
        <div class="status-row">
          <span class="status-name">Companion</span>
          <span class="status-val ${statusTone(state.serverConnection)}" data-testid="status-server"><span class="dot"></span>${statusLabel(state.serverConnection)}</span>
        </div>
        <div class="status-row">
          <span class="status-name">Browser bridge</span>
          <span class="status-val ${bridgeNeeded ? (state.bridgeConnected ? 'good' : 'bad') : ''}"><span class="dot"></span>${bridgeNeeded ? (state.bridgeConnected ? 'Connected' : 'Not connected') : 'Not used'}</span>
        </div>
        <div class="status-row">
          <span class="status-name">Active player</span>
          <span class="status-val ${song.title ? 'good' : ''}" title="${escapeHtml(tabLabel)}"><span class="dot"></span>${escapeHtml(song.title ? 'YouTube Music' : (state.bridgeConnected ? 'Waiting for track' : 'No player'))}</span>
        </div>
        <div class="status-row">
          <span class="status-name">Playback</span>
          <span class="status-val" data-testid="info-playback">${escapeHtml(np.playbackState || 'PAUSED')}</span>
        </div>
        <div class="status-row status-row-stack">
          <span class="status-name">Active tab</span>
          <span class="status-val muted" title="${escapeHtml(tabLabel)}">${escapeHtml(tabLabel)}</span>
        </div>
      </div>

      ${(!overallReady || !song.title) ? `
      <div class="setup-block">
        <div class="setup-block-head">
          <span class="summary-label">Setup</span>
          <span class="setup-state">${overallReady && song.title ? 'Ready' : 'Action needed'}</span>
        </div>
        <div class="setup-steps">
          <div class="setup-step ${state.serverConnection === 'connected' ? 'is-done' : ''}">
            <span class="setup-num">${state.serverConnection === 'connected' ? '✓' : '1'}</span>
            <span class="setup-text"><strong>Companion</strong><span class="muted"> · ${state.serverConnection === 'connected' ? 'Running locally' : 'Run <code>Start Pixel Pod.command</code>'}</span></span>
          </div>
          <div class="setup-step ${bridgeOk ? 'is-done' : ''}">
            <span class="setup-num">${bridgeOk ? '✓' : '2'}</span>
            <span class="setup-text"><strong>Browser bridge</strong><span class="muted"> · ${bridgeNeeded ? (state.bridgeConnected ? 'Extension connected' : 'Load extension, open YouTube Music') : 'Not needed'}</span></span>
          </div>
          <div class="setup-step ${song.title ? 'is-done' : ''}">
            <span class="setup-num">${song.title ? '✓' : '3'}</span>
            <span class="setup-text"><strong>Music</strong><span class="muted"> · ${escapeHtml(song.title || 'Play a track in YouTube Music')}</span></span>
          </div>
        </div>
        <div class="setup-actions">
          <a class="btn btn-primary" href="https://music.youtube.com/" target="_blank" rel="noreferrer">Open YouTube Music</a>
          <button class="btn" type="button" data-copy-text="Open chrome://extensions, turn on Developer mode, click Load unpacked, then select the browser-extension folder from Pixel Companion.">Copy extension steps</button>
        </div>
      </div>` : `
      <div class="ready-note">
        <span class="ready-dot" aria-hidden="true"></span>
        <span>Connected to ${escapeHtml(song.artist ? song.artist : 'YouTube Music')}. Controls are live.</span>
      </div>`}
    </div>
  `;
}

export function renderAdvanced(root, state) {
  const { np, song } = getConnectionModel(state);
  const logs = state.logs || [];
  const commandLog = logs.filter((e) => e.kind === 'command' || e.kind === 'action').slice(-50).reverse();
  const protocolLog = logs.filter((e) => e.kind !== 'command' && e.kind !== 'action').slice(-50).reverse();
  const lastCommand = state.lastCommand || (commandLog[0] ? commandLog[0].message : 'None');
  const advancedOpen = root.querySelector('details[data-advanced]')?.open === true;
  const cmdAck = state.lastCommandAck;
  const expectedAction = state.lastCommandAction || state.lastCommand;
  const cmdAckText = !state.lastCommand
    ? 'No command sent'
    : !cmdAck
      ? 'Sent (no confirmation yet)'
      : (cmdAck.action !== expectedAction
        ? 'Sent (confirmation pending)'
        : (cmdAck.ok ? `Confirmed: ${cmdAck.action}` : `Failed: ${cmdAck.error || cmdAck.action || 'command'}`));

  root.innerHTML = `
    <details class="advanced" data-advanced ${advancedOpen ? 'open' : ''}>
      <summary class="advanced-summary">Advanced details</summary>
      <div class="advanced-body">
        <div class="advanced-section">
          <div class="advanced-section-label">Diagnostics</div>
          <div class="status-list status-list-compact">
            <div class="status-row"><span class="status-name">WebSocket</span><span class="status-val ${statusTone(state.wsConnection)}" data-testid="status-ws"><span class="dot"></span>${statusLabel(state.wsConnection)}</span></div>
            <div class="status-row"><span class="status-name">Simulated device</span><span class="status-val ${statusTone(state.simulatedDeviceConnection)}" data-testid="status-device"><span class="dot"></span>${statusLabel(state.simulatedDeviceConnection)}</span></div>
            <div class="status-row"><span class="status-name">Mode</span><span class="status-val mono">${escapeHtml(state.provider || 'unknown')}</span></div>
            <div class="status-row"><span class="status-name">Song</span><span class="status-val" data-testid="info-song" title="${escapeHtml(song.title || 'None')}">${escapeHtml(song.title || 'None')}</span></div>
            <div class="status-row"><span class="status-name">Tab volume</span><span class="status-val" data-testid="info-volume">${Math.round(Number.isFinite(np.volume) ? np.volume : 0)}%</span></div>
            <div class="status-row"><span class="status-name">Last command</span><span class="status-val mono" data-testid="info-last-command">${escapeHtml(lastCommand || 'None')}</span></div>
            <div class="status-row status-row-stack"><span class="status-name">Command confirmation</span><span class="status-val muted">${escapeHtml(cmdAckText)}</span></div>
            <div class="status-row"><span class="status-name">Network</span><span class="status-val">${state.networkAvailable ? 'Available' : 'Disconnected'}</span></div>
          </div>
        </div>
        <div class="advanced-section">
          <div class="advanced-section-label">Actions</div>
          <div class="debug-actions">
            <button class="btn btn-small" data-dash-action="toggle-network" data-testid="dash-toggle-network">${state.networkAvailable ? 'Simulate network off' : 'Restore network'}</button>
            <button class="btn btn-small" data-dash-action="drop-ws" data-testid="dash-drop-ws">Disconnect WS</button>
            <button class="btn btn-small" data-dash-action="clear-log" data-testid="dash-clear-log">Clear log</button>
          </div>
        </div>
        <div class="advanced-section">
          <div class="advanced-section-label">Logs</div>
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
      </div>
    </details>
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
    const copyBtn = event.target.closest('[data-copy-text]');
    if (copyBtn) {
      const text = copyBtn.getAttribute('data-copy-text');
      if (text && navigator.clipboard) {
        navigator.clipboard.writeText(text).then(() => {
          copyBtn.textContent = 'Copied';
          setTimeout(() => { copyBtn.textContent = 'Copy extension steps'; }, 1400);
        }).catch(() => {});
      }
      return;
    }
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
