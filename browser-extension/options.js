const DEFAULT_URL = 'ws://127.0.0.1:7123/ws/bridge/youtube-music';
const KEY = 'bridgeUrl';
const status = document.getElementById('status');
const input = document.getElementById('url');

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
  status.textContent = message;
  status.className = 'status ' + (isError ? 'error' : 'ok');
}

chrome.storage.local.get([KEY], (result) => {
  input.value = result[KEY] || DEFAULT_URL;
});

document.getElementById('save').addEventListener('click', () => {
  const value = input.value.trim();
  if (!isAllowedBridgeUrl(value)) {
    show('Use a local ws://localhost:7123/ws/bridge/youtube-music URL.', true);
    return;
  }
  chrome.storage.local.set({ [KEY]: value }, () => show('Saved. Reload the YouTube Music tab.', false));
});

document.getElementById('reset').addEventListener('click', () => {
  input.value = DEFAULT_URL;
  chrome.storage.local.set({ [KEY]: DEFAULT_URL }, () => show('Reset to default.', false));
});
