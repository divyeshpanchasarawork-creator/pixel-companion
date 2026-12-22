import test from 'node:test';
import assert from 'node:assert/strict';
import { Actions } from '../protocol.js';
import { bindVirtualPod, createVirtualPod, renderVirtualPod } from '../virtual-pod.js';

function appState(playbackState) {
  return {
    nowPlaying: {
      song: { title: 'Younger And Hotter Than Me', artist: 'Selena Gomez', durationSeconds: 190, artworkUrl: '' },
      playbackState,
      volume: 42,
      positionSeconds: 116
    },
    provider: 'simulated',
    bridgeConnected: false,
    serverConnection: 'connected',
    wsConnection: 'connected',
    device: { state: 'CONNECTED' },
    networkAvailable: true
  };
}

test('virtual pod shows current state and hardware action button', () => {
  const root = { innerHTML: '' };
  const pod = createVirtualPod();

  renderVirtualPod(root, appState('PLAYING'), pod.getState());
  assert.match(root.innerHTML, /data-pod="state">PLAYING</);
  assert.match(root.innerHTML, /class="pod-eq is-playing"/);
  assert.doesNotMatch(root.innerHTML, /pod-screen-state">PLAYING/);
  assert.match(root.innerHTML, /data-vpod="play" aria-label="Pause"[^>]*data-pod="play">PAUSE/);
  assert.match(root.innerHTML, /data-vpod="prev"/);
  assert.match(root.innerHTML, /data-vpod="next"/);
  assert.match(root.innerHTML, /data-vpod="encoder-press"/);
  assert.match(root.innerHTML, /data-vpod="volume-down"/);
  assert.match(root.innerHTML, /data-vpod="volume-up"/);
  assert.doesNotMatch(root.innerHTML, /data-vpod="power"/);
  assert.doesNotMatch(root.innerHTML, /data-vpod="reset-wifi"/);
  assert.match(root.innerHTML, /class="pod-volume-overlay " data-pod="volume-overlay" aria-hidden="true"/);

  renderVirtualPod(root, appState('PAUSED'), pod.getState());
  assert.match(root.innerHTML, /data-pod="state">PAUSED</);
  assert.match(root.innerHTML, /class="pod-eq "/);
  assert.match(root.innerHTML, /data-vpod="play" aria-label="Play"[^>]*data-pod="play">PLAY/);
});

test('virtual pod offers both portrait displays and keeps long text rollable', () => {
  const root = { innerHTML: '' };
  const pod = createVirtualPod();

  renderVirtualPod(root, appState('PLAYING'), pod.getState());
  assert.match(root.innerHTML, /data-display="st7735"/);
  assert.match(root.innerHTML, /class="pod-screen pod-screen-tft"/);
  assert.match(root.innerHTML, /data-vpod-display="st7735"/);
  assert.match(root.innerHTML, /data-vpod-display="ssd1306"/);
  assert.match(root.innerHTML, /class="pod-title-line pod-tft-title"/);
  assert.match(root.innerHTML, /class="pod-artist-line" data-pod="artist-line"/);
  assert.match(root.innerHTML, /class="pod-artist-track"/);
  assert.doesNotMatch(root.innerHTML, /Younger And Hotter Than Me<\/div>/);

  pod.set({ displayMode: 'ssd1306' });
  renderVirtualPod(root, appState('PLAYING'), pod.getState());
  assert.match(root.innerHTML, /data-display="ssd1306"/);
  assert.match(root.innerHTML, /class="pod-screen pod-screen-oled"/);
  assert.match(root.innerHTML, /class="pod-title-line pod-oled-title"/);
});


test('encoder press sends toggle play through the command path', () => {
  const listeners = {};
  const root = {
    addEventListener(type, fn) { listeners[type] = fn; }
  };
  const pod = createVirtualPod();
  const sent = [];
  bindVirtualPod(root, pod, (action) => sent.push(action));

  const btn = { getAttribute: (name) => (name === 'data-vpod' ? 'encoder-press' : null) };
  listeners.click({ target: { closest: (selector) => (selector === '[data-vpod]' ? btn : null) } });

  assert.deepEqual(sent, [Actions.TOGGLE_PLAY]);
  assert.equal(pod.getState().lastAction, Actions.TOGGLE_PLAY);
});

test('display selector switches display without sending a hardware command', () => {
  const listeners = {};
  const root = {
    addEventListener(type, fn) { listeners[type] = fn; }
  };
  const pod = createVirtualPod();
  const sent = [];
  bindVirtualPod(root, pod, (action) => sent.push(action));

  const btn = { getAttribute: (name) => (name === 'data-vpod-display' ? 'ssd1306' : null) };
  listeners.click({ target: { closest: (selector) => (selector === '[data-vpod-display]' ? btn : null) } });

  assert.deepEqual(sent, []);
  assert.equal(pod.getState().displayMode, 'ssd1306');
});

test('virtual pod volume buttons send volume commands without wheel changes', () => {
  const listeners = {};
  const root = {
    addEventListener(type, fn) { listeners[type] = fn; }
  };
  const pod = createVirtualPod({ volumePreview: 42 });
  const sent = [];
  bindVirtualPod(root, pod, (action) => sent.push(action));

  const click = (key) => {
    const btn = { getAttribute: (name) => (name === 'data-vpod' ? key : null) };
    listeners.click({
      target: {
        closest: (selector) => (selector === '[data-vpod-display]' || selector === '[data-vpod-view]') ? null : (selector === '[data-vpod]' ? btn : null)
      }
    });
  };

  click('volume-up');
  renderVirtualPod(root, appState('PLAYING'), pod.getState());
  assert.match(root.innerHTML, /class="pod-volume-overlay is-visible"/);
  click('volume-down');

  assert.deepEqual(sent, [Actions.VOLUME_UP, Actions.VOLUME_DOWN]);
  assert.equal(listeners.wheel, undefined);
  assert.equal(pod.getState().volumePreview, 42);
  assert.equal(pod.getState().volumeOverlayUntil > Date.now(), true);
});

test('virtual pod shows Wi-Fi bridge and Studio connection symbols', () => {
  const root = { innerHTML: '' };
  const pod = createVirtualPod();
  const base = appState('PLAYING');

  renderVirtualPod(root, base, pod.getState());
  assert.match(root.innerHTML, /pod-icon-wifi is-on/);
  assert.match(root.innerHTML, /pod-icon-bridge is-na/);
  assert.match(root.innerHTML, /pod-icon-studio is-on/);

  renderVirtualPod(root, { ...base, provider: 'esp32-bridge', bridgeConnected: true }, pod.getState());
  assert.match(root.innerHTML, /pod-icon-bridge is-on/);

  renderVirtualPod(root, { ...base, provider: 'esp32-bridge', bridgeConnected: false, networkAvailable: true }, pod.getState());
  assert.match(root.innerHTML, /pod-icon-bridge is-connecting/);

  renderVirtualPod(root, {
    ...base,
    networkAvailable: false,
    serverConnection: 'disconnected',
    wsConnection: 'disconnected',
    device: { state: 'DISCONNECTED' }
  }, pod.getState());
  assert.match(root.innerHTML, /pod-icon-wifi is-off/);
  assert.match(root.innerHTML, /pod-icon-studio is-off/);
});

test('virtual pod supports scaled 2x and raw 1:1 preview modes', () => {
  const listeners = {};
  const root = {
    innerHTML: '',
    addEventListener(type, fn) { listeners[type] = fn; }
  };
  const pod = createVirtualPod();
  bindVirtualPod(root, pod, () => {});

  renderVirtualPod(root, appState('PLAYING'), pod.getState());
  assert.match(root.innerHTML, /data-vpod-view="scaled2x"/);
  assert.match(root.innerHTML, /data-vpod-view="raw"/);
  assert.match(root.innerHTML, /class="pod-preview is-scaled2x"/);

  listeners.click({ target: { closest: (selector) => (selector === '[data-vpod-view]' ? { getAttribute: () => 'raw' } : null) } });
  assert.equal(pod.getState().viewMode, 'raw');

  renderVirtualPod(root, appState('PLAYING'), pod.getState());
  assert.match(root.innerHTML, /class="pod-preview is-raw"/);
});
