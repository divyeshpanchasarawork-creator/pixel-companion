(function () {
  const DEFAULT_BRIDGE_URL = 'ws://pixelpod.local/ws/bridge/youtube-music';
  const BRIDGE_PATH = '/ws/bridge/youtube-music';

  function isAllowedIpLiteral(host) {
    const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!m) return false;
    const o = m.slice(1).map(Number);
    if (o.some((n) => n < 0 || n > 255)) return false;
    return o[0] === 127 || o[0] === 10 || (o[0] === 192 && o[1] === 168) ||
      (o[0] === 172 && o[1] >= 16 && o[1] <= 31);
  }

  function isAllowedBridgeUrl(value) {
    if (typeof value !== 'string') return false;
    let url;
    try {
      url = new URL(value);
    } catch {
      return false;
    }
    if (url.protocol !== 'ws:' && url.protocol !== 'wss:') return false;
    if (url.username || url.password || url.search || url.hash) return false;
    if (url.pathname !== BRIDGE_PATH && url.pathname !== BRIDGE_PATH + '/') return false;
    const host = url.hostname.toLowerCase();
    const allowedHost = host === 'localhost' || host === 'pixelpod.local' || isAllowedIpLiteral(host);
    if (!allowedHost) return false;
    if (url.port && url.port !== '80' && url.port !== '443' && url.port !== '7123') return false;
    return true;
  }

  globalThis.DEFAULT_BRIDGE_URL = DEFAULT_BRIDGE_URL;
  globalThis.isAllowedBridgeUrl = isAllowedBridgeUrl;
})();
