import test from 'node:test';
import assert from 'node:assert/strict';
import { SimulatedDevice } from '../simulated-device.js';
import { Actions, MessageTypes } from '../protocol.js';

class FakeWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances = [];

  constructor(url) {
    this.url = url;
    this.readyState = FakeWebSocket.CONNECTING;
    this.sent = [];
    this.listeners = { open: [], message: [], close: [], error: [] };
    FakeWebSocket.instances.push(this);
  }

  addEventListener(type, fn) {
    this.listeners[type].push(fn);
  }

  send(data) {
    this.sent.push(JSON.parse(data));
  }

  triggerOpen() {
    this.readyState = FakeWebSocket.OPEN;
    this.listeners.open.forEach((fn) => fn({}));
  }

  triggerMessage(data) {
    const payload = typeof data === 'string' ? data : JSON.stringify(data);
    this.listeners.message.forEach((fn) => fn({ data: payload }));
  }

  triggerClose(code = 1006, reason = '') {
    this.readyState = FakeWebSocket.CLOSED;
    this.listeners.close.forEach((fn) => fn({ code, reason }));
  }

  triggerError() {
    this.listeners.error.forEach((fn) => fn(new Error('ws error')));
  }

  close() {
    if (this.readyState === FakeWebSocket.CLOSED) return;
    this.readyState = FakeWebSocket.CLOSED;
    this.listeners.close.forEach((fn) => fn({ code: 1000, reason: 'client' }));
  }
}

function createFakeTimers() {
  let nextId = 1;
  const intervals = new Map();
  const timeouts = new Map();
  return {
    intervals,
    timeouts,
    setInterval(fn, ms) {
      const id = nextId++;
      intervals.set(id, { fn, ms });
      return id;
    },
    clearInterval(id) {
      intervals.delete(id);
    },
    setTimeout(fn, ms) {
      const id = nextId++;
      timeouts.set(id, { fn, ms });
      return id;
    },
    clearTimeout(id) {
      timeouts.delete(id);
    }
  };
}

function makeStatusResponse(overrides = {}) {
  return {
    ok: true,
    status: 200,
    async text() {
      return JSON.stringify({
        provider: overrides.provider || 'simulated',
        playback: {
          song: { id: '1', title: 'Track', artist: 'Artist', album: 'Album', durationSeconds: 100, artworkUrl: '', positionSeconds: 1 },
          playbackState: 'PAUSED',
          volume: 40,
          positionSeconds: 1,
          updatedAt: '2026-01-01T00:00:00Z'
        },
        device: { state: 'CONNECTED', clientType: 'SIMULATED', connectedAt: 't1', lastSeenAt: 't2' }
      });
    }
  };
}

test('sendCommand rejects without fetch when network is down and logs an error', async () => {
  FakeWebSocket.instances = [];
  const timers = createFakeTimers();
  const events = [];
  let fetchCalls = 0;
  const fetchImpl = async () => {
    fetchCalls += 1;
    return makeStatusResponse();
  };
  const pod = new SimulatedDevice({
    baseUrl: '',
    wsUrl: 'ws://localhost/ws/pixelpod',
    fetchImpl,
    WebSocketCtor: FakeWebSocket,
    timers,
    heartbeatMs: 10000,
    pollMs: 10000,
    reconnectMs: 50,
    onEvent: (e) => events.push(e)
  });

  pod.setNetworkAvailable(false);
  await assert.rejects(() => pod.sendCommand(Actions.PLAY), /Network unavailable/);
  assert.equal(fetchCalls, 0);
  const errorEvent = events.find((e) => e.type === 'error' && e.payload.code === 'NETWORK_UNAVAILABLE');
  const logEvent = events.find((e) => e.type === 'log' && e.payload.level === 'error' && /network unavailable/i.test(e.payload.message));
  assert.ok(errorEvent);
  assert.ok(logEvent);
});

test('dropWebSocket triggers reconnect REGISTER and RESYNC', async () => {
  FakeWebSocket.instances = [];
  const timers = createFakeTimers();
  const events = [];
  const fetchImpl = async () => makeStatusResponse();
  const pod = new SimulatedDevice({
    baseUrl: '',
    wsUrl: 'ws://localhost/ws/pixelpod',
    fetchImpl,
    WebSocketCtor: FakeWebSocket,
    timers,
    heartbeatMs: 10000,
    pollMs: 10000,
    reconnectMs: 25,
    onEvent: (e) => events.push(e)
  });

  await pod.connect();
  assert.equal(FakeWebSocket.instances.length, 1);
  const ws1 = FakeWebSocket.instances[0];
  ws1.triggerOpen();
  assert.equal(ws1.sent[0].type, MessageTypes.REGISTER);

  pod.dropWebSocket();
  assert.equal(timers.timeouts.size, 1);

  for (const [id, t] of timers.timeouts.entries()) {
    timers.clearTimeout(id);
    t.fn();
  }

  assert.equal(FakeWebSocket.instances.length, 2);
  const ws2 = FakeWebSocket.instances[1];
  ws2.triggerOpen();
  assert.equal(ws2.sent[0].type, MessageTypes.REGISTER);

  ws2.triggerMessage({
    protocolVersion: 1,
    type: 'REGISTER_ACK',
    deviceId: 'pixelcompanion-01',
    requestId: 'ack-1',
    timestamp: '2026-01-01T00:00:00Z',
    payload: { accepted: true }
  });

  const types = ws2.sent.map((m) => m.type);
  assert.deepEqual(types.slice(0, 2), [MessageTypes.REGISTER, MessageTypes.RESYNC]);
  const reconnectLog = events.find((e) => e.type === 'log' && /WebSocket interrupted/i.test(e.payload.message));
  assert.ok(reconnectLog);
});

test('bridge mode status polling does not replay stale playback state', async () => {
  const timers = createFakeTimers();
  const events = [];
  const pod = new SimulatedDevice({
    baseUrl: '',
    wsUrl: 'ws://localhost/ws/pixelpod',
    fetchImpl: async () => makeStatusResponse({ provider: 'youtube-music-bridge' }),
    WebSocketCtor: FakeWebSocket,
    timers,
    heartbeatMs: 10000,
    pollMs: 10000,
    reconnectMs: 50,
    onEvent: (e) => events.push(e)
  });

  await pod.fetchStatus();

  assert.ok(events.some((e) => e.type === 'statusPayload' && e.payload.provider === 'youtube-music-bridge'));
  assert.equal(events.filter((e) => e.type === 'state').length, 0);
});

test('simulated mode status polling still emits playback state', async () => {
  const timers = createFakeTimers();
  const events = [];
  const pod = new SimulatedDevice({
    baseUrl: '',
    wsUrl: 'ws://localhost/ws/pixelpod',
    fetchImpl: async () => makeStatusResponse({ provider: 'simulated' }),
    WebSocketCtor: FakeWebSocket,
    timers,
    heartbeatMs: 10000,
    pollMs: 10000,
    reconnectMs: 50,
    onEvent: (e) => events.push(e)
  });

  await pod.fetchStatus();

  assert.ok(events.some((e) => e.type === 'state' && e.payload.playbackState === 'PAUSED'));
});
