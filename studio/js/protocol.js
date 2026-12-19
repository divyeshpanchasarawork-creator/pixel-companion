export const PROTOCOL_VERSION = 1;
export const DEVICE_ID = 'pixelcompanion-01';
export const WS_PATH = '/ws/pixelpod';

export const Actions = Object.freeze({
  PLAY: 'PLAY',
  PAUSE: 'PAUSE',
  TOGGLE_PLAY: 'TOGGLE_PLAY',
  NEXT: 'NEXT',
  PREVIOUS: 'PREVIOUS',
  VOLUME_UP: 'VOLUME_UP',
  VOLUME_DOWN: 'VOLUME_DOWN'
});

export const ActionList = Object.freeze(Object.values(Actions));

export const ClientTypes = Object.freeze({
  SIMULATED: 'SIMULATED'
});

export const PlaybackStates = Object.freeze({
  PLAYING: 'PLAYING',
  PAUSED: 'PAUSED'
});

export const DeviceStates = Object.freeze({
  CONNECTED: 'CONNECTED',
  DISCONNECTED: 'DISCONNECTED'
});

export const MessageTypes = Object.freeze({
  REGISTER: 'REGISTER',
  HEARTBEAT: 'HEARTBEAT',
  COMMAND: 'COMMAND',
  UNREGISTER: 'UNREGISTER',
  RESYNC: 'RESYNC',
  REGISTER_ACK: 'REGISTER_ACK',
  HEARTBEAT_ACK: 'HEARTBEAT_ACK',
  STATE_UPDATE: 'STATE_UPDATE',
  DEVICE_STATE: 'DEVICE_STATE',
  NOW_PLAYING_UPDATE: 'NOW_PLAYING_UPDATE',
  COMMAND_ACK: 'COMMAND_ACK',
  ERROR: 'ERROR'
});

export const ErrorCodes = Object.freeze({
  MALFORMED_MESSAGE: 'MALFORMED_MESSAGE',
  UNSUPPORTED_PROTOCOL: 'UNSUPPORTED_PROTOCOL',
  INVALID_DEVICE_ID: 'INVALID_DEVICE_ID',
  INVALID_MESSAGE_TYPE: 'INVALID_MESSAGE_TYPE',
  UNSUPPORTED_MESSAGE_TYPE: 'UNSUPPORTED_MESSAGE_TYPE',
  MISSING_PAYLOAD: 'MISSING_PAYLOAD',
  INVALID_PAYLOAD: 'INVALID_PAYLOAD',
  COMMAND_REJECTED: 'COMMAND_REJECTED',
  INTERNAL_ERROR: 'INTERNAL_ERROR'
});

export function createRequestId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'req-' + Math.random().toString(16).slice(2) + '-' + Date.now().toString(16);
}

export function nowIso() {
  return new Date().toISOString();
}

export function buildEnvelope(type, payload, options = {}) {
  const deviceId = options.deviceId || DEVICE_ID;
  const requestId = options.requestId || createRequestId();
  const timestamp = options.timestamp || nowIso();
  return {
    protocolVersion: PROTOCOL_VERSION,
    type,
    deviceId,
    requestId,
    timestamp,
    payload
  };
}

export function buildCommandEnvelope(action, options = {}) {
  return buildEnvelope(MessageTypes.COMMAND, { action }, options);
}

export function buildRestCommand(action, options = {}) {
  return {
    protocolVersion: PROTOCOL_VERSION,
    deviceId: options.deviceId || DEVICE_ID,
    action,
    requestId: options.requestId || createRequestId()
  };
}

export function buildRegisterEnvelope(options = {}) {
  return buildEnvelope(MessageTypes.REGISTER, {
    clientType: options.clientType || ClientTypes.SIMULATED,
    model: options.model || 'Pixel Companion Studio',
    firmwareVersion: options.firmwareVersion || 'sim-1'
  }, options);
}

export function buildHeartbeatEnvelope(options = {}) {
  return buildEnvelope(MessageTypes.HEARTBEAT, {}, options);
}

export function buildUnregisterEnvelope(options = {}) {
  return buildEnvelope(MessageTypes.UNREGISTER, {}, options);
}

export function buildResyncEnvelope(options = {}) {
  return buildEnvelope(MessageTypes.RESYNC, {}, options);
}

export function parseEnvelope(raw) {
  let message = raw;
  if (typeof raw === 'string') {
    try {
      message = JSON.parse(raw);
    } catch {
      return { ok: false, error: { code: ErrorCodes.MALFORMED_MESSAGE, message: 'Message is not valid JSON' } };
    }
  }
  const validation = validateEnvelope(message);
  if (!validation.ok) {
    return validation;
  }
  return { ok: true, value: message };
}

export function validateEnvelope(message) {
  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    return { ok: false, error: { code: ErrorCodes.MALFORMED_MESSAGE, message: 'Message must be a JSON object' } };
  }
  if (message.protocolVersion !== PROTOCOL_VERSION) {
    return { ok: false, error: { code: ErrorCodes.UNSUPPORTED_PROTOCOL, message: 'Unsupported protocol version' } };
  }
  if (typeof message.deviceId !== 'string' || message.deviceId.length === 0) {
    return { ok: false, error: { code: ErrorCodes.INVALID_DEVICE_ID, message: 'deviceId is required' } };
  }
  if (typeof message.type !== 'string' || message.type.length === 0) {
    return { ok: false, error: { code: ErrorCodes.INVALID_MESSAGE_TYPE, message: 'type is required' } };
  }
  if (!Object.values(MessageTypes).includes(message.type)) {
    return { ok: false, error: { code: ErrorCodes.UNSUPPORTED_MESSAGE_TYPE, message: 'Unsupported message type' } };
  }
  if (!Object.prototype.hasOwnProperty.call(message, 'payload')) {
    return { ok: false, error: { code: ErrorCodes.MISSING_PAYLOAD, message: 'payload is required' } };
  }
  if (!message.payload || typeof message.payload !== 'object' || Array.isArray(message.payload)) {
    return { ok: false, error: { code: ErrorCodes.INVALID_PAYLOAD, message: 'payload must be an object' } };
  }
  if (message.type === MessageTypes.COMMAND) {
    if (!ActionList.includes(message.payload.action)) {
      return { ok: false, error: { code: ErrorCodes.INVALID_PAYLOAD, message: 'Invalid command action' } };
    }
  }
  return { ok: true };
}

export function formatTime(totalSeconds) {
  const value = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0;
  const minutes = Math.floor(value / 60);
  const seconds = value % 60;
  return String(minutes) + ':' + String(seconds).padStart(2, '0');
}

export function formatActionLabel(action) {
  const labels = {
    [Actions.PLAY]: 'Play',
    [Actions.PAUSE]: 'Pause',
    [Actions.TOGGLE_PLAY]: 'Play/Pause',
    [Actions.NEXT]: 'Next',
    [Actions.PREVIOUS]: 'Previous',
    [Actions.VOLUME_UP]: 'Volume Up',
    [Actions.VOLUME_DOWN]: 'Volume Down'
  };
  return labels[action] || action || '';
}

export function isServerMessageType(type) {
  return [
    MessageTypes.REGISTER_ACK,
    MessageTypes.HEARTBEAT_ACK,
    MessageTypes.STATE_UPDATE,
    MessageTypes.DEVICE_STATE,
    MessageTypes.NOW_PLAYING_UPDATE,
    MessageTypes.COMMAND_ACK,
    MessageTypes.ERROR
  ].includes(type);
}

export function clampVolume(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.min(100, Math.max(0, Math.round(num)));
}
