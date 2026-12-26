let lastSent = '';

function qs(selectors) {
  for (const selector of selectors) {
    const node = document.querySelector(selector);
    if (node) return node;
  }
  return null;
}

function textFrom(node) {
  if (!node) return '';
  return (node.textContent || '').trim();
}

function parseTime(value) {
  if (!value) return 0;
  const parts = value.trim().split(':').map((part) => Number.parseInt(part, 10));
  if (parts.some((part) => Number.isNaN(part))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0];
}

function clampVolume(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 50;
  return Math.max(0, Math.min(100, Math.round(num)));
}

function upgradeArtworkUrl(url) {
  const raw = String(url || '').trim();
  if (!raw) return '';
  try {
    // YouTube Music / Google CDN thumbnails often encode size as =w60-h60-...
    if (raw.includes('googleusercontent.com')) {
      const upgraded = raw
        .replace(/=w\d+-h\d+([^?]*)/, '=w544-h544$1')
        .replace(/=s\d+([^?]*)/, '=s544$1');
      return upgraded;
    }
    return raw;
  } catch (_e) {
    return raw;
  }
}

function getVolumeSlider() {
  return qs([
    'ytmusic-player-bar #volume-slider',
    '#volume-slider',
    'ytmusic-player-bar tp-yt-paper-slider#volume-slider',
    'tp-yt-paper-slider#volume-slider',
    '#expand-volume-slider'
  ]);
}

function readSliderVolume(slider) {
  if (!slider) return null;
  const raw = slider.value ?? slider.getAttribute?.('value') ?? slider.getAttribute?.('aria-valuenow') ?? slider.getAttribute?.('aria-valuetext');
  const value = Number(raw);
  if (!Number.isFinite(value)) return null;
  // Some sliders expose 0..1, most YTM sliders expose 0..100.
  if (value >= 0 && value <= 1) return clampVolume(value * 100);
  if (value > 100 && value <= 1000) return clampVolume(value / 10);
  return clampVolume(value);
}

function getVolume() {
  const slider = getVolumeSlider();
  const sliderVol = readSliderVolume(slider);
  if (sliderVol != null) return sliderVol;
  const video = document.querySelector('video');
  if (video && typeof video.volume === 'number') return clampVolume(video.volume * 100);
  return 50;
}

function getPlaybackState() {
  const video = document.querySelector('video');
  const title = textFrom(qs(['ytmusic-player-bar .title', '.ytmusic-player-bar .title', '.title.ytmusic-player-bar']));
  const subtitle = textFrom(qs(['ytmusic-player-bar .byline', '.ytmusic-player-bar .byline', '.byline.ytmusic-player-bar']));
  const subtitleParts = subtitle.split('•').map((part) => part.trim()).filter(Boolean);
  const artist = subtitleParts[0] || 'Unknown artist';
  const album = subtitleParts[1] || 'YouTube Music';
  const artworkNode = qs(['ytmusic-player-bar img', '#song-image img', '.thumbnail-image-wrapper img']);
  const artworkRaw = artworkNode ? (artworkNode.currentSrc || artworkNode.src || '') : '';
  const artworkUrl = upgradeArtworkUrl(artworkRaw);
  const timeInfo = textFrom(qs(['ytmusic-player-bar .time-info', '.time-info.ytmusic-player-bar']));
  let durationSeconds = video && Number.isFinite(video.duration) ? Math.floor(video.duration) : 0;
  let positionSeconds = video && Number.isFinite(video.currentTime) ? Math.floor(video.currentTime) : 0;
  if (timeInfo.includes('/')) {
    const parts = timeInfo.split('/').map((part) => part.trim());
    if (parts.length === 2) {
      const parsedPos = parseTime(parts[0]);
      const parsedDur = parseTime(parts[1]);
      if (parsedPos) positionSeconds = parsedPos;
      if (parsedDur) durationSeconds = parsedDur;
    }
  }
  const volume = getVolume();
  const playbackState = video && !video.paused ? 'PLAYING' : 'PAUSED';
  const id = (title + '|' + artist).toLowerCase().replace(/\s+/g, '-').slice(0, 120) || 'ytm-unknown';
  return {
    id,
    title: title || 'Unknown title',
    artist,
    album,
    artworkUrl,
    durationSeconds,
    positionSeconds,
    volume,
    playbackState
  };
}

function clickButton(selectors) {
  const node = qs(selectors);
  if (!node) return false;
  node.click();
  return true;
}

function setVolume(nextVolume) {
  const next = clampVolume(nextVolume);
  let applied = false;
  const slider = getVolumeSlider();
  if (slider) {
    try {
      const current = readSliderVolume(slider);
      // Avoid re-applying same value to prevent feedback loops.
      if (current !== next) {
        slider.value = next;
        if (typeof slider.setAttribute === 'function') {
          slider.setAttribute('value', String(next));
          slider.setAttribute('aria-valuenow', String(next));
        }
        if ('immediateValue' in slider) slider.immediateValue = next;
        // Fire minimal events; avoid duplicating value-changed variants that can cause YT to reapply unexpectedly.
        slider.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        slider.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      }
      applied = true;
    } catch (_) {
      // fall back to media element below
    }
  }

  // Only touch the media element when no slider is available.
  if (!slider) {
    const video = document.querySelector('video');
    if (video) {
      try {
        video.volume = next / 100;
        if (next > 0 && video.muted) video.muted = false;
        applied = true;
      } catch (_) {}
    }
  }
  return applied;
}

function changeVolume(direction) {
  const delta = direction === 'up' ? 10 : -10;
  // Use the slider's actual current value when available to stay in sync with YT UI.
  const base = getVolume();
  return setVolume(base + delta);
}

function handleCommand(action) {
  const video = document.querySelector('video');
  let ok = false;
  switch (action) {
    case 'PLAY':
      if (video) { void video.play(); ok = true; } else { ok = clickButton(['#play-pause-button', 'tp-yt-paper-icon-button.play-pause-button']); }
      break;
    case 'PAUSE':
      if (video) { video.pause(); ok = true; } else { ok = clickButton(['#play-pause-button', 'tp-yt-paper-icon-button.play-pause-button']); }
      break;
    case 'TOGGLE_PLAY':
      if (video) {
        if (video.paused) { void video.play(); } else { video.pause(); }
        ok = true;
      } else {
        ok = clickButton(['#play-pause-button', 'tp-yt-paper-icon-button.play-pause-button']);
      }
      break;
    case 'NEXT':
      ok = clickButton(['.next-button', '#left-controls .next-button', 'tp-yt-paper-icon-button.next-button']);
      break;
    case 'PREVIOUS':
      ok = clickButton(['.previous-button', '#left-controls .previous-button', 'tp-yt-paper-icon-button.previous-button']);
      break;
    case 'VOLUME_UP':
      ok = changeVolume('up');
      break;
    case 'VOLUME_DOWN':
      ok = changeVolume('down');
      break;
    default:
      ok = false;
  }
  // Give YT a moment to apply volume/player changes before reporting observed state.
  setTimeout(() => sendState(true), 80);
  setTimeout(() => sendState(true), 350);
  return ok;
}

function sendState(force) {
  const payload = getPlaybackState();
  if (!payload.title) return;
  const serialized = JSON.stringify(payload);
  if (!force && serialized === lastSent) return;
  lastSent = serialized;
  try {
    chrome.runtime.sendMessage({
      type: 'bridge:state',
      payload,
      nowPlaying: { title: payload.title, artist: payload.artist, playbackState: payload.playbackState }
    });
  } catch (_) {}
}

function bindMediaListeners() {
  const video = document.querySelector('video');
  if (!video || video.__pixelpodBound) return;
  video.__pixelpodBound = true;
  ['play', 'pause', 'ended', 'loadedmetadata', 'durationchange', 'emptied'].forEach((evt) => {
    video.addEventListener(evt, () => sendState(true), { passive: true });
  });
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.type) return false;
  if (message.type === 'ytm:command') {
    const ok = handleCommand(message.action);
    setTimeout(() => sendState(true), 120);
    setTimeout(() => sendState(true), 500);
    sendResponse({ ok });
    return true;
  }
  if (message.type === 'ytm:getState') {
    sendResponse({ ok: true, state: getPlaybackState() });
    return true;
  }
  return false;
});

setInterval(() => { bindMediaListeners(); sendState(false); }, 1000);
document.addEventListener('yt-navigate-finish', () => { bindMediaListeners(); sendState(true); }, { passive: true });
document.addEventListener('visibilitychange', () => { if (!document.hidden) sendState(true); }, { passive: true });
new MutationObserver(() => {
  const now = Date.now();
  if (now - (window.__pixelpodLastMutationStateAt || 0) < 400) return;
  window.__pixelpodLastMutationStateAt = now;
  bindMediaListeners();
  sendState(true);
}).observe(document.documentElement, { subtree: true, childList: true, characterData: true });
bindMediaListeners();
sendState(true);
