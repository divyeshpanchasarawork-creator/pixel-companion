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
    networkAvailable: true
  };
}

test('virtual pod shows current state and hardware action button', () => {
  const root = { innerHTML: '' };
  const pod = createVirtualPod();

  renderVirtualPod(root, appState('PLAYING'), pod.getState());
  assert.match(root.innerHTML, />PLAYING</);
  assert.match(root.innerHTML, /data-vpod="play" aria-label="Pause"[^>]*data-pod="play">PAUSE/);
  assert.match(root.innerHTML, /data-vpod="prev"/);
  assert.match(root.innerHTML, /data-vpod="next"/);
  assert.match(root.innerHTML, /data-vpod="encoder-press"/);
  assert.doesNotMatch(root.innerHTML, /data-vpod="power"/);
  assert.doesNotMatch(root.innerHTML, /data-vpod="reset-wifi"/);

  renderVirtualPod(root, appState('PAUSED'), pod.getState());
  assert.match(root.innerHTML, />PAUSED</);
  assert.match(root.innerHTML, /data-vpod="play" aria-label="Play"[^>]*data-pod="play">PLAY/);
});

test('virtual pod offers both portrait displays and keeps long titles rollable', () => {
  const root = { innerHTML: '' };
  const pod = createVirtualPod();

  renderVirtualPod(root, appState('PLAYING'), pod.getState());
  assert.match(root.innerHTML, /data-display="st7735"/);
  assert.match(root.innerHTML, /class="pod-screen pod-screen-tft"/);
  assert.match(root.innerHTML, /data-vpod-display="st7735"/);
  assert.match(root.innerHTML, /data-vpod-display="ssd1306"/);
  assert.match(root.innerHTML, /class="pod-title-line pod-tft-title"/);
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
