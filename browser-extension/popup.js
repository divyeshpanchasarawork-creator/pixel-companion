const dot = document.getElementById('dot');
const statusTitle = document.getElementById('statusTitle');
const statusMsg = document.getElementById('statusMsg');
const companionState = document.getElementById('companionState');
const youtubeState = document.getElementById('youtubeState');
const nowPlaying = document.getElementById('nowPlaying');
const tabPicker = document.getElementById('tabPicker');
const tabSelect = document.getElementById('tabSelect');

function setStatus(kind, title, msg) {
  dot.className = 'dot ' + (kind || '');
  statusTitle.textContent = title;
  statusMsg.textContent = msg;
}

async function refresh() {
  const res = await chrome.runtime.sendMessage({ type: 'popup:getState' }).catch(() => null);
  const state = (res && res.state) ? res.state : {};
  const companion = Boolean(state.companionConnected);
  const yt = Boolean(state.youtubeTab);
  companionState.textContent = companion ? 'Connected' : 'Not connected';
  youtubeState.textContent = yt ? 'Tab open' : 'Not open';
  const np = state.nowPlaying;
  nowPlaying.textContent = np && np.title ? (np.title + (np.artist ? ' — ' + np.artist : '')) : '—';

  const tabs = Array.isArray(state.youtubeTabs) ? state.youtubeTabs : [];
  if (tabs.length > 1) {
    tabPicker.style.display = 'block';
    const activeId = state.controlledTabId || state.controlledAutoTabId || null;
    const autoSelected = activeId && !state.controlledTabId ? ' selected' : '';
    tabSelect.innerHTML = `<option value=""${autoSelected}>Auto${activeId && !state.controlledTabId ? ` (${state.controlledTabTitle || 'recommended'})` : ' (recommended)'}</option>` + tabs.map((t) => {
      const selected = state.controlledTabId && state.controlledTabId === t.id ? ' selected' : '';
      const flags = [t.audible ? 'playing' : '', t.active ? 'active' : ''].filter(Boolean).join(', ');
      const label = t.title + (flags ? ` (${flags})` : '');
      return `<option value="${t.id}"${selected}>${label.replace(/</g,'&lt;')}</option>`;
    }).join('');
  } else {
    tabPicker.style.display = 'none';
    tabSelect.innerHTML = '';
  }

  if (companion && yt) {
    setStatus('ok', 'Connected', state.controlledTabTitle ? `Controlling: ${state.controlledTabTitle}` : 'Pixel Companion is ready.');
  } else if (!companion && yt) {
    setStatus('bad', 'Pixel Pod not found', 'Turn Pixel Pod on (same Wi-Fi). For Mac test mode, set bridge URL to localhost in Settings, then Retry.');
  } else if (companion && !yt) {
    setStatus('warn', 'Open YouTube Music', 'Bridge is connected. Open YouTube Music and play a song.');
  } else {
    setStatus('bad', 'Not connected', 'Turn Pixel Pod on and open YouTube Music. (Mac test mode: run Start Pixel Pod.command and use localhost Settings.)');
  }
}

tabSelect.addEventListener('change', async () => {
  const val = tabSelect.value ? Number(tabSelect.value) : null;
  await chrome.runtime.sendMessage({ type: 'popup:setTab', tabId: val });
  refresh();
});

document.getElementById('openStudio').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'popup:openStudio' });
  window.close();
});
document.getElementById('openYtm').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'popup:openYouTubeMusic' });
  window.close();
});
document.getElementById('retry').addEventListener('click', async () => {
  setStatus('warn', 'Retrying…', 'Checking connection.');
  await chrome.runtime.sendMessage({ type: 'popup:retry' });
  setTimeout(refresh, 800);
});
document.getElementById('settings').addEventListener('click', (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});

refresh();
