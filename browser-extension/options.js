const POD_URL = 'ws://pixelpod.local/ws/bridge/youtube-music';
const MAC_URL = 'ws://127.0.0.1:7123/ws/bridge/youtube-music';
const DEFAULT_URL = POD_URL;
const statusEl = document.getElementById('status');
const input = document.getElementById('bridgeUrl');
const tokenInput = document.getElementById('pairingToken');

function isAllowedPairingToken(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{4,32}$/.test(value.trim());
}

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
  if (tokenInput && res) tokenInput.value = res.pairingToken || '';
});

function originPatternsForBridgeUrl(value) {
  try {
    const url = new URL(value);
    const host = url.host;
    return [`http://${host}/*`, `https://${host}/*`, `ws://${host}/*`, `wss://${host}/*`];
  } catch {
    return [];
  }
}

function ensureBridgePermission(value, cb) {
  const origins = originPatternsForBridgeUrl(value);
  if (!origins.length) return cb(false);
  chrome.permissions.contains({ origins }, (has) => {
    if (chrome.runtime.lastError) return cb(false);
    if (has) return cb(true);
    chrome.permissions.request({ origins }, (granted) => {
      if (chrome.runtime.lastError) return cb(false);
      cb(Boolean(granted));
    });
  });
}

document.getElementById('save').addEventListener('click', () => {
  const value = input.value.trim();
  if (!isAllowedBridgeUrl(value)) {
    show('Use a local URL like ws://192.168.29.28/ws/bridge/youtube-music, ws://pixelpod.local/ws/bridge/youtube-music, or ws://127.0.0.1:7123/ws/bridge/youtube-music (Mac test mode).', true);
    return;
  }
  const token = tokenInput ? tokenInput.value.trim() : '';
  if (token && !isAllowedPairingToken(token)) {
    show('Use a 4-32 character pairing token from Pixel Pod, or leave it blank for Mac test mode.', true);
    return;
  }
  ensureBridgePermission(value, (granted) => {
    if (!granted) {
      show('Permission for this Pixel Pod address was not granted.', true);
      return;
    }
    chrome.runtime.sendMessage({ type: 'options:saveUrl', url: value }, (res) => {
      if (!res || !res.ok) {
        show((res && res.error) || 'Could not save.', true);
        return;
      }
      chrome.runtime.sendMessage({ type: 'options:saveToken', pairingToken: token }, (tokenRes) => {
        if (tokenRes && tokenRes.ok) show('Saved. The extension will connect now.', false);
        else show((tokenRes && tokenRes.error) || 'Could not save pairing token.', true);
      });
    });
  });
});

document.getElementById('reset').addEventListener('click', () => {
  input.value = POD_URL;
  chrome.runtime.sendMessage({ type: 'options:saveUrl', url: POD_URL }, (res) => {
    if (res && res.ok) show('Reset to Pixel Pod (pixelpod.local).', false);
    else show((res && res.error) || 'Could not reset.', true);
  });
});

document.getElementById('usePod')?.addEventListener('click', () => {
  input.value = MAC_URL;
  chrome.runtime.sendMessage({ type: 'options:saveUrl', url: MAC_URL }, (res) => {
    if (res && res.ok) show('Set to Mac test mode (localhost).', false);
    else show((res && res.error) || 'Could not save.', true);
  });
});

document.getElementById('test').addEventListener('click', () => {
  const value = input.value.trim();
  if (!isAllowedBridgeUrl(value)) {
    show('Use a local URL like ws://pixelpod.local/ws/bridge/youtube-music or ws://127.0.0.1:7123/ws/bridge/youtube-music.', true);
    return;
  }
  show('Testing connection…', false);
  let done = false;
  const ws = new WebSocket(value);
  const timer = setTimeout(() => {
    if (done) return;
    done = true;
    try { ws.close(); } catch {}
    show('Could not connect. Make sure Pixel Pod is on and on the same Wi-Fi (or Mac test mode is running).', true);
  }, 2500);
  ws.addEventListener('open', () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    try { ws.close(); } catch {}
    show('Connected.', false);
  });
  ws.addEventListener('error', () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    show('Could not connect. Make sure Pixel Pod is on (or Mac test mode is running).', true);
  });
});
