import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore, reducer, createInitialState, selectDisplayModel } from '../state-store.js';
import { Actions } from '../protocol.js';

test('reducer handles status and command progression', () => {
  let state = createInitialState();
  state = reducer(state, { type: 'server/status', status: 'connected' });
  state = reducer(state, { type: 'ws/status', status: 'connecting' });
  state = reducer(state, { type: 'device/status', status: 'connected' });
  state = reducer(state, { type: 'command/sent', action: Actions.NEXT, at: '2026-01-01T00:00:00Z' });
  assert.equal(state.serverConnection, 'connected');
  assert.equal(state.wsConnection, 'connecting');
  assert.equal(state.simulatedDeviceConnection, 'connected');
  assert.equal(state.lastCommand, 'Next');
  assert.equal(state.lastCommandAt, '2026-01-01T00:00:00Z');
});

test('reducer stores now playing and device state', () => {
  let state = createInitialState();
  state = reducer(state, {
    type: 'nowPlaying/set',
    payload: {
      song: {
        id: '1',
        title: 'Neon Dusk',
        artist: 'Pixel Companion',
        album: 'Studio',
        durationSeconds: 200,
        artworkUrl: '',
        positionSeconds: 12
      },
      playbackState: 'PLAYING',
      volume: 55,
      positionSeconds: 12,
      updatedAt: '2026-01-01T00:00:00Z'
    }
  });
  state = reducer(state, {
    type: 'device/state',
    payload: { state: 'CONNECTED', clientType: 'SIMULATED', connectedAt: 't1', lastSeenAt: 't2' }
  });
  assert.equal(state.nowPlaying.song.title, 'Neon Dusk');
  assert.equal(state.nowPlaying.playbackState, 'PLAYING');
  assert.equal(state.nowPlaying.volume, 55);
  assert.equal(state.device.state, 'CONNECTED');
  assert.equal(state.device.lastSeenAt, 't2');
});

test('store subscribe and log cap', () => {
  const store = createStore(createInitialState());
  let seen = 0;
  store.subscribe(() => { seen += 1; });
  for (let i = 0; i < 85; i += 1) {
    store.dispatch({ type: 'log/add', message: 'm' + i, at: '2026-01-01T00:00:00Z' });
  }
  const state = store.getState();
  assert.equal(seen, 85);
  assert.equal(state.logs.length, 80);
  assert.equal(state.logs[0].message, 'm84');
});

test('selectDisplayModel provides safe defaults', () => {
  const model = selectDisplayModel(createInitialState());
  assert.equal(model.title, 'No track loaded');
  assert.equal(model.playbackState, 'PAUSED');
  assert.equal(model.volume, 0);
});
