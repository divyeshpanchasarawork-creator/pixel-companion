const dot = document.getElementById('dot');
const statusTitle = document.getElementById('statusTitle');
const statusMsg = document.getElementById('statusMsg');
const companionState = document.getElementById('companionState');
const youtubeState = document.getElementById('youtubeState');
const nowPlaying = document.getElementById('nowPlaying');

function setStatus(kind, title, msg) {
  dot.className = 'dot ' + (kind || '');
  statusTitle.textContent = title;
  statusMsg.textContent = msg;
}

async function refresh() {
  const res = await chrome.runtime.sendMessage({ type: 'popup:getState' }).catch(() => null);
  const state = res && res.state ? res.state : {};
  const companion = Boolean(state.companionConnected);
  const yt = Boolean(state.youtubeTab);
  companionState.textContent = companion ? 'Connected' : 'Not connected';
  youtubeState.textContent = yt ? 'Tab open' : 'Not open';
  const np = state.nowPlaying;
  nowPlaying.textContent = np && np.title ? (np.title + (np.artist ? ' — ' + np.artist : '')) : '—';

  if (companion && yt) {
    setStatus('ok', 'Connected', 'Pixel Companion is ready. Play music in YouTube Music.');
  } else if (!companion && yt) {
    setStatus('bad', 'Companion not found', 'Start Pixel Companion on this computer, then click Retry.');
  } else if (companion && !yt) {
    setStatus('warn', 'Open YouTube Music', 'Companion is running. Open YouTube Music to start.');
  } else {
    setStatus('bad', 'Not connected', 'Start Pixel Companion and open YouTube Music.');
  }
}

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
