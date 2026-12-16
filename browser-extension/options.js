const DEFAULT_URL = 'ws://pixelpod.local/ws/bridge/youtube-music';
const statusEl = document.getElementById('status');
const input = document.getElementById('bridgeUrl');

function isAllowedBridgeUrl(value) {
  try {
    const url = new URL(value);
    const host = url.hostname;
    const allowedHost =
      host === 'localhost' || host === '127.0.0.1' || host === 'pixelpod.local' ||
      /^192\.168\.\d{1,3}\.\d{1,3}$/.test(host) ||
      /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(host);
    const allowedPath = url.pathname === '/ws/bridge/youtube-music' || url.pathname === '/ws/bridge/youtube-music/';
    return (url.protocol === 'ws:' || url.protocol === 'wss:') && allowedHost && allowedPath;
  } catch {
    return false;
  }
}

function show(message, isError) {
  statusEl.textContent = message;
  statusEl.className = isError ? 'error' : 'ok';
}

chrome.runtime.sendMessage({ type: 'options:getUrl' }, (res) => {
  input.value = (res && res.url) || DEFAULT_URL;
});

document.getElementById('save').addEventListener('click', () => {
  const value = input.value.trim();
  if (!isAllowedBridgeUrl(value)) {
    show('Use a local URL like ws://pixelpod.local/ws/bridge/youtube-music or a local IP.', true);
    return;
  }
  chrome.runtime.sendMessage({ type: 'options:saveUrl', url: value }, (res) => {
    if (res && res.ok) show('Saved. The extension will connect to the Pixel Pod.', false);
    else show((res && res.error) || 'Could not save.', true);
  });
});

document.getElementById('reset').addEventListener('click', () => {
  input.value = DEFAULT_URL;
  chrome.runtime.sendMessage({ type: 'options:saveUrl', url: DEFAULT_URL }, (res) => {
    if (res && res.ok) show('Reset to default (pixelpod.local).', false);
    else show((res && res.error) || 'Could not reset.', true);
  });
});

document.getElementById('test').addEventListener('click', () => {
  const value = input.value.trim();
  if (!isAllowedBridgeUrl(value)) {
    show('Use a local URL like ws://pixelpod.local/ws/bridge/youtube-music.', true);
    return;
  }
  show('Testing connection…', false);
  let done = false;
  const ws = new WebSocket(value);
  const timer = setTimeout(() => {
    if (done) return;
    done = true;
    try { ws.close(); } catch {}
    show('Could not connect. Make sure Pixel Pod is powered on and on the same Wi-Fi.', true);
  }, 2500);
  ws.addEventListener('open', () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    try { ws.close(); } catch {}
    show('Connected to Pixel Pod.', false);
  });
  ws.addEventListener('error', () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    show('Could not connect. Make sure Pixel Pod is powered on and on the same Wi-Fi.', true);
  });
});
