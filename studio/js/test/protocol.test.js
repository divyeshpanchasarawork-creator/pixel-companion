import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Actions,
  DEVICE_ID,
  ErrorCodes,
  PROTOCOL_VERSION,
  buildRestCommand,
  buildCommandEnvelope,
  buildRegisterEnvelope,
  formatActionLabel,
  formatTime,
  parseEnvelope,
  validateEnvelope
} from '../protocol.js';

test('buildRestCommand builds shared REST envelope', () => {
  const cmd = buildRestCommand(Actions.NEXT, { requestId: 'req-1', deviceId: DEVICE_ID });
  assert.deepEqual(cmd, {
    protocolVersion: PROTOCOL_VERSION,
    deviceId: DEVICE_ID,
    action: 'NEXT',
    requestId: 'req-1'
  });
});

test('buildCommandEnvelope builds websocket command envelope', () => {
  const msg = buildCommandEnvelope(Actions.PLAY, { requestId: 'req-2', timestamp: '2026-01-01T00:00:00Z' });
  assert.equal(msg.protocolVersion, PROTOCOL_VERSION);
  assert.equal(msg.type, 'COMMAND');
  assert.equal(msg.deviceId, DEVICE_ID);
  assert.equal(msg.requestId, 'req-2');
  assert.equal(msg.timestamp, '2026-01-01T00:00:00Z');
  assert.deepEqual(msg.payload, { action: 'PLAY' });
});

test('parseEnvelope parses valid JSON envelope', () => {
  const raw = JSON.stringify(buildRegisterEnvelope({ requestId: 'r1', timestamp: '2026-01-01T00:00:00Z' }));
  const parsed = parseEnvelope(raw);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.value.type, 'REGISTER');
  assert.equal(parsed.value.payload.clientType, 'SIMULATED');
});

test('parseEnvelope rejects malformed JSON', () => {
  const parsed = parseEnvelope('{nope');
  assert.equal(parsed.ok, false);
  assert.equal(parsed.error.code, ErrorCodes.MALFORMED_MESSAGE);
});

test('validateEnvelope rejects unsupported protocol version', () => {
  const result = validateEnvelope({
    protocolVersion: 2,
    type: 'STATE_UPDATE',
    deviceId: DEVICE_ID,
    requestId: 'r1',
    timestamp: '2026-01-01T00:00:00Z',
    payload: {}
  });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, ErrorCodes.UNSUPPORTED_PROTOCOL);
});

test('validateEnvelope rejects invalid command payload', () => {
  const result = validateEnvelope({
    protocolVersion: PROTOCOL_VERSION,
    type: 'COMMAND',
    deviceId: DEVICE_ID,
    requestId: 'r1',
    timestamp: '2026-01-01T00:00:00Z',
    payload: { action: 'NOPE' }
  });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, ErrorCodes.INVALID_PAYLOAD);
});

test('validateEnvelope rejects missing payload', () => {
  const result = validateEnvelope({
    protocolVersion: PROTOCOL_VERSION,
    type: 'HEARTBEAT',
    deviceId: DEVICE_ID,
    requestId: 'r1',
    timestamp: '2026-01-01T00:00:00Z'
  });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, ErrorCodes.MISSING_PAYLOAD);
});

test('formatTime and formatActionLabel helpers', () => {
  assert.equal(formatTime(0), '0:00');
  assert.equal(formatTime(65), '1:05');
  assert.equal(formatTime(600), '10:00');
  assert.equal(formatActionLabel(Actions.TOGGLE_PLAY), 'Play/Pause');
  assert.equal(formatActionLabel(Actions.VOLUME_UP), 'Volume Up');
});
