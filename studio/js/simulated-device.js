import {
  Actions,
  ActionList,
  DEVICE_ID,
  MessageTypes,
  WS_PATH,
  buildCommandEnvelope,
  buildHeartbeatEnvelope,
  buildRegisterEnvelope,
  buildResyncEnvelope,
  buildRestCommand,
  buildUnregisterEnvelope,
  parseEnvelope
} from './protocol.js';

const DEFAULT_HEARTBEAT_MS = 15000;
const DEFAULT_POLL_MS = 5000;
const DEFAULT_RECONNECT_MS = 2000;

function isBridgeProvider(provider) {
  return provider === 'youtube-music-bridge' || provider === 'esp32-bridge';
}

function defaultTimers() {
  return {
    setInterval: (...args) => setInterval(...args),
    clearInterval: (...args) => clearInterval(...args),
    setTimeout: (...args) => setTimeout(...args),
    clearTimeout: (...args) => clearTimeout(...args)
  };
}

export class SimulatedDevice {
  constructor(options = {}) {
    this.baseUrl = options.baseUrl ?? '';
    this.wsUrl = options.wsUrl ?? null;
    this.deviceId = options.deviceId || DEVICE_ID;
    this.clientType = options.clientType || 'SIMULATED';
    this.fetchImpl = options.fetchImpl || (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null);
    this.WebSocketCtor = options.WebSocketCtor || (typeof WebSocket !== 'undefined' ? WebSocket : null);
    this.timers = options.timers || defaultTimers();
    this.onEvent = typeof options.onEvent === 'function' ? options.onEvent : () => {};
    this.heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
    this.pollMs = options.pollMs ?? DEFAULT_POLL_MS;
    this.reconnectMs = options.reconnectMs ?? DEFAULT_RECONNECT_MS;

    this.networkAvailable = options.networkAvailable !== false;
    this.socket = null;
    this.heartbeatTimer = null;
    this.pollTimer = null;
    this.reconnectTimer = null;
    this.started = false;
    this.manualClose = false;
    this.registered = false;
    this.lastProvider = null;
  }

  emit(type, payload) {
    this.onEvent({ type, payload, at: new Date().toISOString() });
  }

  log(level, message, details) {
    this.emit('log', { level, message, details });
  }

  setNetworkAvailable(available) {
    this.networkAvailable = Boolean(available);
    this.emit('status', { networkAvailable: this.networkAvailable });
    if (!this.networkAvailable) {
      this.log('warn', 'Network disconnected');
      this._closeSocket(false);
      this._stopHeartbeat();
      this._emitConnectionState('disconnected');
    } else {
      this.log('info', 'Network reconnected');
      if (this.started) {
        this._ensureSocket();
        this.fetchStatus().catch((err) => {
          this.emit('error', { code: 'STATUS_FETCH_FAILED', message: err.message });
        });
      }
    }
  }

  async connect() {
    this.started = true;
    if (!this.networkAvailable) {
      const err = new Error('Network unavailable');
      this.log('error', 'Cannot connect while network is unavailable');
      this.emit('error', { code: 'NETWORK_UNAVAILABLE', message: err.message });
      throw err;
    }
    this._startPolling();
    this._ensureSocket();
    await this.fetchStatus();
  }

  async disconnect() {
    this.started = false;
    this._clearReconnect();
    this._stopPolling();
    this._stopHeartbeat();
    if (this.socket && this._isSocketOpen()) {
      try {
        this._sendOverSocket(buildUnregisterEnvelope({ deviceId: this.deviceId }));
      } catch {
      }
    }
    this._closeSocket(true);
    this.registered = false;
    this._emitConnectionState('disconnected');
    this.log('info', 'Simulated device disconnected');
  }

  async reconnect() {
    this.log('info', 'Manual reconnect requested');
    this.setNetworkAvailable(true);
    if (!this.started) {
      await this.connect();
      return;
    }
    this._closeSocket(false);
    this._ensureSocket();
    await this.fetchStatus();
  }

  dropWebSocket() {
    this.log('warn', 'WebSocket interrupted');
    this._closeSocket(false);
    this._stopHeartbeat();
    if (this.networkAvailable && this.started) {
      this._scheduleReconnect();
    }
  }

  async sendCommand(action) {
    if (!ActionList.includes(action)) {
      const err = new Error('Unsupported action: ' + action);
      this.emit('error', { code: 'INVALID_ACTION', message: err.message });
      throw err;
    }
    if (!this.networkAvailable) {
      const err = new Error('Network unavailable');
      this.log('error', 'Command blocked: network unavailable', { action });
      this.emit('error', { code: 'NETWORK_UNAVAILABLE', message: err.message, action });
      throw err;
    }
    if (!this.fetchImpl) {
      const err = new Error('Fetch API unavailable');
      this.emit('error', { code: 'NO_FETCH', message: err.message });
      throw err;
    }
    const body = buildRestCommand(action, { deviceId: this.deviceId });
    const url = this.baseUrl + '/api/v1/commands';
    this.log('info', 'Sending command ' + action, body);
    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    let data = null;
    const text = await res.text();
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { raw: text };
      }
    }
    if (!res.ok) {
      const message = (data && (data.message || data.error)) || ('HTTP ' + res.status);
      const err = new Error(message);
      this.log('error', 'Command failed: ' + action, { status: res.status, data });
      this.emit('error', { code: 'COMMAND_HTTP_ERROR', message, status: res.status, data });
      throw err;
    }
    const hasStatus = data && typeof data === 'object' && ('status' in data || 'ok' in data);
    const ok = hasStatus
      ? (data.ok === true || ['EXECUTED', 'ACCEPTED', 'FORWARDED', 'QUEUED', 'DUPLICATE'].includes(data.status))
      : true;
    if (hasStatus && data.ok === false) {
      const err = new Error(data.error || data.errorCode || 'Command rejected');
      this.emit('commandAck', { action, ok: false, data });
      throw err;
    }
    this.log('info', 'Command accepted: ' + action, data || {});
    this.emit('commandAck', { action, ok, data });
    if (!isBridgeProvider(this.lastProvider)) this.fetchStatus().catch(() => {});
    return data;
  }

  heartbeat() {
    if (!this._isSocketOpen()) return false;
    try {
      this._sendOverSocket(buildHeartbeatEnvelope({ deviceId: this.deviceId }));
      this.log('debug', 'Heartbeat sent');
      return true;
    } catch (err) {
      this.emit('error', { code: 'HEARTBEAT_FAILED', message: err.message });
      return false;
    }
  }

  resync() {
    if (!this._isSocketOpen()) return false;
    try {
      this._sendOverSocket(buildResyncEnvelope({ deviceId: this.deviceId }));
      this.log('info', 'Resync requested');
      return true;
    } catch (err) {
      this.emit('error', { code: 'RESYNC_FAILED', message: err.message });
      return false;
    }
  }

  async fetchStatus(options = {}) {
    if (!this.networkAvailable) {
      const err = new Error('Network unavailable');
      this.emit('error', { code: 'NETWORK_UNAVAILABLE', message: err.message });
      throw err;
    }
    if (!this.fetchImpl) {
      const err = new Error('Fetch API unavailable');
      this.emit('error', { code: 'NO_FETCH', message: err.message });
      throw err;
    }
    const url = this.baseUrl + '/api/v1/status';
    const res = await this.fetchImpl(url, { method: 'GET' });
    const text = await res.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { raw: text };
      }
    }
    if (!res.ok) {
      const err = new Error('Status fetch failed: HTTP ' + res.status);
      this.log('error', err.message);
      this.emit('error', { code: 'STATUS_HTTP_ERROR', message: err.message, status: res.status, data });
      throw err;
    }
    this.log('debug', 'Status fetched');
    if (data) {
      if (data.provider) this.lastProvider = data.provider;
      this.emit('statusPayload', data);
      if (data.playback && (options.forceState || !isBridgeProvider(data.provider))) {
        this.emit('state', data.playback);
      }
      if (data.device) {
        this.emit('deviceState', data.device);
      }
    }
    return data;
  }

  destroy() {
    this.started = false;
    this._clearReconnect();
    this._stopPolling();
    this._stopHeartbeat();
    this._closeSocket(true);
  }

  _resolveWsUrl() {
    if (this.wsUrl) return this.wsUrl;
    if (typeof location !== 'undefined' && location.host) {
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      return proto + '//' + location.host + WS_PATH;
    }
    return 'ws://127.0.0.1:7123' + WS_PATH;
  }

  _ensureSocket() {
    if (!this.networkAvailable || !this.started) return;
    if (!this.WebSocketCtor) {
      this.log('warn', 'WebSocket API unavailable');
      return;
    }
    if (this.socket && (this._isSocketOpen() || this._isSocketConnecting())) {
      return;
    }
    const url = this._resolveWsUrl();
    this.manualClose = false;
    this.registered = false;
    this.log('info', 'Opening WebSocket', { url });
    this.emit('connection', { phase: 'connecting' });
    try {
      this.socket = new this.WebSocketCtor(url);
    } catch (err) {
      this.emit('error', { code: 'WS_CREATE_FAILED', message: err.message });
      this._scheduleReconnect();
      return;
    }
    this._bindSocket(this.socket);
  }

  _bindSocket(socket) {
    const onOpen = () => {
      if (this.socket !== socket) return;
      this.log('info', 'WebSocket connected');
      this.emit('connection', { phase: 'open' });
      this._clearReconnect();
      this._sendRegister();
      this._startHeartbeat();
    };
    const onMessage = (event) => {
      if (this.socket !== socket) return;
      this._handleSocketMessage(event.data);
    };
    const onClose = (event) => {
      if (this.socket !== socket) return;
      this.log('warn', 'WebSocket closed', { code: event && event.code, reason: event && event.reason });
      this._stopHeartbeat();
      this.registered = false;
      this.emit('connection', { phase: 'closed', code: event && event.code, reason: event && event.reason });
      this._emitConnectionState('disconnected');
      if (this.networkAvailable && this.started && !this.manualClose) {
        this._scheduleReconnect();
      }
    };
    const onError = () => {
      if (this.socket !== socket) return;
      this.log('error', 'WebSocket error');
      this.emit('error', { code: 'WS_ERROR', message: 'WebSocket error' });
    };

    if (typeof socket.addEventListener === 'function') {
      socket.addEventListener('open', onOpen);
      socket.addEventListener('message', onMessage);
      socket.addEventListener('close', onClose);
      socket.addEventListener('error', onError);
    } else {
      socket.onopen = onOpen;
      socket.onmessage = onMessage;
      socket.onclose = onClose;
      socket.onerror = onError;
    }
  }

  _handleSocketMessage(raw) {
    const parsed = parseEnvelope(raw);
    if (!parsed.ok) {
      this.log('warn', 'Invalid inbound message', parsed.error);
      this.emit('error', parsed.error);
      return;
    }
    const message = parsed.value;
    this.log('debug', 'WS message received: ' + message.type, message.payload);
    switch (message.type) {
      case MessageTypes.REGISTER_ACK:
        this.registered = true;
        this._emitConnectionState('connected');
        this.resync();
        this.fetchStatus().catch(() => {});
        break;
      case MessageTypes.HEARTBEAT_ACK:
        this.emit('heartbeatAck', message.payload);
        break;
      case MessageTypes.STATE_UPDATE:
      case MessageTypes.NOW_PLAYING_UPDATE:
        this.emit('state', message.payload);
        break;
      case MessageTypes.DEVICE_STATE:
        this.emit('deviceState', message.payload);
        this._emitConnectionState(message.payload && message.payload.state === 'CONNECTED' ? 'connected' : 'disconnected');
        break;
      case MessageTypes.COMMAND_ACK:
        this.emit('commandAck', message.payload);
        break;
      case MessageTypes.ERROR:
        this.emit('error', message.payload);
        this.log('error', 'Server error: ' + (message.payload && message.payload.message || 'unknown'));
        break;
      default:
        this.log('debug', 'Unhandled message type: ' + message.type);
    }
  }

  _sendRegister() {
    this._sendOverSocket(buildRegisterEnvelope({ deviceId: this.deviceId, clientType: this.clientType }));
    this.log('info', 'REGISTER sent');
  }

  _sendOverSocket(envelope) {
    if (!this._isSocketOpen()) {
      throw new Error('WebSocket not open');
    }
    const payload = JSON.stringify(envelope);
    this.socket.send(payload);
  }

  _isSocketOpen() {
    return this.socket && this.socket.readyState === 1;
  }

  _isSocketConnecting() {
    return this.socket && this.socket.readyState === 0;
  }

  _closeSocket(manual) {
    this.manualClose = Boolean(manual);
    if (this.socket) {
      try {
        if (typeof this.socket.close === 'function') {
          this.socket.close();
        }
      } catch {
      }
    }
    this.socket = null;
  }

  _startHeartbeat() {
    this._stopHeartbeat();
    if (!this.heartbeatMs) return;
    this.heartbeatTimer = this.timers.setInterval(() => {
      if (this.networkAvailable && this._isSocketOpen()) {
        this.heartbeat();
      }
    }, this.heartbeatMs);
  }

  _stopHeartbeat() {
    if (this.heartbeatTimer) {
      this.timers.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  _startPolling() {
    this._stopPolling();
    if (!this.pollMs) return;
    this.pollTimer = this.timers.setInterval(() => {
      if (this.networkAvailable && this.started) {
        this.fetchStatus().catch(() => {});
      }
    }, this.pollMs);
  }

  _stopPolling() {
    if (this.pollTimer) {
      this.timers.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  _scheduleReconnect() {
    if (this.reconnectTimer || !this.started || !this.networkAvailable) return;
    this.emit('connection', { phase: 'reconnecting' });
    this.reconnectTimer = this.timers.setTimeout(() => {
      this.reconnectTimer = null;
      if (this.started && this.networkAvailable) {
        this._ensureSocket();
      }
    }, this.reconnectMs);
  }

  _clearReconnect() {
    if (this.reconnectTimer) {
      this.timers.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  _emitConnectionState(state) {
    this.emit('connection', { phase: state });
  }
}
