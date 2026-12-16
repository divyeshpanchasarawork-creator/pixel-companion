const DEFAULT_URL = 'ws://127.0.0.1:7123/ws/bridge/youtube-music';
const KEY = 'bridgeUrl';
const statusEl = document.getElementById('status');
const input = document.getElementById('bridgeUrl');

function isAllowedBridgeUrl(value) {
  try {
    const url = new URL(value);
    const isLocalHost = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    return (url.protocol === 'ws:' || url.protocol === 'wss:') && isLocalHost && url.pathname === '/ws/bridge/youtube-music';
  } catch {
    return false;
  }
}

function show(message, isError) {
  statusEl.textContent = message;
  statusEl.className = isError ? 'error' : 'ok';
}

chrome.storage.local.get([KEY], (result) => {
  input.value = result[KEY] || DEFAULT_URL;
});

document.getElementById('save').addEventListener('click', () => {
  const value = input.value.trim();
  if (!isAllowedBridgeUrl(value)) {
    show('Use a local URL like ws://127.0.0.1:7123/ws/bridge/youtube-music.', true);
    return;
  }
  chrome.storage.local.set({ [KEY]: value }, () => show('Saved. Reload your YouTube Music tab.', false));
});

document.getElementById('reset').addEventListener('click', () => {
  input.value = DEFAULT_URL;
  chrome.storage.local.set({ [KEY]: DEFAULT_URL }, () => show('Reset to default.', false));
});

document.getElementById('test').addEventListener('click', () => {
  const value = input.value.trim();
  if (!isAllowedBridgeUrl(value)) {
    show('Use a local URL like ws://127.0.0.1:7123/ws/bridge/youtube-music.', true);
    return;
  }
  show('Testing connection…', false);
  let done = false;
  const ws = new WebSocket(value);
  const timer = setTimeout(() => {
    if (done) return;
    done = true;
    try { ws.close(); } catch {}
    show('Could not connect. Make sure Pixel Companion is running.', true);
  }, 2500);
  ws.addEventListener('open', () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    try { ws.close(); } catch {}
    show('Connected to Pixel Companion.', false);
  });
  ws.addEventListener('error', () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    show('Could not connect. Make sure Pixel Companion is running.', true);
  });
});
