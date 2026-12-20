import { PlaybackStates, formatActionLabel } from './protocol.js';

export const initialState = Object.freeze({
  serverConnection: 'disconnected',
  simulatedDeviceConnection: 'disconnected',
  wsConnection: 'disconnected',
  networkAvailable: true,
  lastCommand: 'None',
  lastCommandAction: null,
  lastCommandAt: null,
  nowPlaying: {
    song: null,
    playbackState: PlaybackStates.PAUSED,
    volume: 0,
    positionSeconds: 0,
    updatedAt: null
  },
  device: {
    state: 'DISCONNECTED',
    clientType: 'SIMULATED',
    connectedAt: null,
    lastSeenAt: null
  },
  provider: 'unknown',
  bridgeConnected: false,
  controlledTab: null,
  lastCommandAck: null,
  logs: []
});

function cloneNowPlaying(np) {
  return {
    song: np.song ? { ...np.song } : null,
    playbackState: np.playbackState,
    volume: np.volume,
    positionSeconds: np.positionSeconds,
    updatedAt: np.updatedAt
  };
}

function normalizeArtworkUrl(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (/^(https?:|data:image\/|blob:|file:|\/|\.\.?\/|assets\/)/i.test(trimmed)) return trimmed;
  return '';
}

function cloneState(state) {
  return {
    ...state,
    nowPlaying: cloneNowPlaying(state.nowPlaying),
    device: { ...state.device },
    logs: state.logs.map((entry) => ({ ...entry }))
  };
}

export function createInitialState(overrides = {}) {
  const base = cloneState(initialState);
  return {
    ...base,
    ...overrides,
    nowPlaying: { ...base.nowPlaying, ...(overrides.nowPlaying || {}) },
    device: { ...base.device, ...(overrides.device || {}) },
    logs: Array.isArray(overrides.logs) ? overrides.logs.map((e) => ({ ...e })) : base.logs
  };
}

export function reducer(state, action) {
  switch (action.type) {
    case 'server/status': {
      return { ...state, serverConnection: action.status };
    }
    case 'provider/set': {
      return { ...state, provider: action.provider || state.provider };
    }
    case 'bridge/set': {
      return { ...state, bridgeConnected: Boolean(action.connected) };
    }
    case 'controlledTab/set': {
      return { ...state, controlledTab: action.tab || null };
    }
    case 'commandAck/set': {
      return { ...state, lastCommandAck: action.ack || null };
    }
    case 'device/status': {
      return { ...state, simulatedDeviceConnection: action.status };
    }
    case 'ws/status': {
      return { ...state, wsConnection: action.status };
    }
    case 'network/set': {
      return { ...state, networkAvailable: Boolean(action.available) };
    }
    case 'command/sent': {
      return {
        ...state,
        lastCommand: formatActionLabel(action.action) || action.action || 'None',
        lastCommandAction: action.action || null,
        lastCommandAt: action.at || new Date().toISOString()
      };
    }
    case 'nowPlaying/set': {
      const payload = action.payload || {};
      const song = payload.song ? { ...payload.song, artworkUrl: normalizeArtworkUrl(payload.song.artworkUrl) } : null;
      return {
        ...state,
        nowPlaying: {
          song,
          playbackState: payload.playbackState || state.nowPlaying.playbackState,
          volume: Number.isFinite(payload.volume) ? payload.volume : state.nowPlaying.volume,
          positionSeconds: Number.isFinite(payload.positionSeconds)
            ? payload.positionSeconds
            : (song && Number.isFinite(song.positionSeconds) ? song.positionSeconds : state.nowPlaying.positionSeconds),
          updatedAt: payload.updatedAt || new Date().toISOString()
        }
      };
    }
    case 'device/state': {
      const payload = action.payload || {};
      return {
        ...state,
        device: {
          state: payload.state || state.device.state,
          clientType: payload.clientType || state.device.clientType,
          connectedAt: payload.connectedAt ?? state.device.connectedAt,
          lastSeenAt: payload.lastSeenAt ?? state.device.lastSeenAt
        }
      };
    }
    case 'log/add': {
      const entry = {
        id: action.id || String(Date.now()) + '-' + Math.random().toString(16).slice(2),
        level: action.level || 'info',
        kind: action.kind || 'info',
        message: action.message || '',
        at: action.at || new Date().toISOString()
      };
      const next = [entry, ...state.logs].slice(0, 80);
      return { ...state, logs: next };
    }
    case 'log/clear': {
      return { ...state, logs: [] };
    }
    default:
      return state;
  }
}

export function createStore(initial = createInitialState()) {
  let state = initial;
  const listeners = new Set();

  function getState() {
    return state;
  }

  function dispatch(action) {
    state = reducer(state, action);
    listeners.forEach((listener) => listener(state, action));
    return state;
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  return { getState, dispatch, subscribe };
}

export function selectDisplayModel(state) {
  const np = state?.nowPlaying || {};
  const song = np.song || {};
  return {
    title: song.title || 'No track loaded',
    artist: song.artist || '—',
    album: song.album || '—',
    artworkUrl: normalizeArtworkUrl(song.artworkUrl),
    durationSeconds: Number.isFinite(song.durationSeconds) ? song.durationSeconds : 0,
    positionSeconds: Number.isFinite(np.positionSeconds) ? np.positionSeconds : 0,
    playbackState: np.playbackState || PlaybackStates.PAUSED,
    volume: Number.isFinite(np.volume) ? np.volume : 0,
    serverConnection: state.serverConnection,
    wsConnection: state.wsConnection,
    networkAvailable: state.networkAvailable
  };
}
