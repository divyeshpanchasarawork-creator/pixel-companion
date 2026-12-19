# Pixel Companion Protocol v1

Canonical contract index: [`contracts.md`](contracts.md).

Pixel Companion uses one versioned JSON protocol for the Java companion, the simulator, and the future ESP32 firmware. The simulator does not use a simulation-only command path.

## Product/runtime boundary

- **Mac test mode (dev):** Java Spring Boot companion (`companion/`) is the active runtime.
- **Product mode:** ESP32 firmware is the active runtime. Studio is served by ESP32 at `http://pixelpod.local/studio/`.
- **Browser extension:** bridge + provider adapter only. It observes player state and executes generic commands.
- **Rule:** only one runtime may control a player at a time.

## State ownership

- **Desired intent:** command requested by UI/API/hardware. Identified by `commandId`.
- **Observed state:** player state reported by the extension/bridge after observing the actual player. Identified by monotonic `stateSeq` (bridge session) and `stateRevision` (runtime-applied).
- **ACK semantics:** a bridge ACK means the extension accepted/executed/failed the command. It does **not** mean playback state changed. Playback state changes only from observed bridge state.

## Transports

| Transport | Endpoint | Purpose |
|---|---|---|
| HTTP | `POST /api/v1/commands` | Command submission |
| HTTP | `GET /api/v1/status` | Runtime/bridge/playback status snapshot |
| HTTP | `GET /api/v1/now-playing` | Current observed playback snapshot |
| WebSocket | `/ws/pixelpod` | Registration, heartbeats, commands, reconnection, state updates, errors |
| WebSocket | `/ws/bridge/youtube-music` | Browser extension bridge (ESP32 product runtime / Java Mac test runtime) |

All JSON timestamps use ISO-8601 UTC strings. Every command includes `protocolVersion: 1`.

## Command request

```json
{
  "protocolVersion": 1,
  "deviceId": "pixelcompanion-01",
  "action": "NEXT",
  "requestId": "7b1e4a2c",
  "commandId": "cmd-7b1e4a2c"
}
```

| Field | Type | Required | Notes |
|---|---|---|---|
| `protocolVersion` | integer | yes | Must be `1` |
| `deviceId` | string | yes | Registered device/client identifier |
| `action` | enum | yes | See Actions |
| `requestId` | string | no | Correlates request/response logs |
| `commandId` | string | no | Unique command lifecycle id; runtime may assign when omitted |

Response (current Java dev runtime) is a `PlaybackSnapshot`. Product runtime target is a command receipt plus observed-state updates (see `contracts.md`).

## WebSocket envelope

Every `/ws/pixelpod` message uses this envelope:

```json
{
  "protocolVersion": 1,
  "type": "REGISTER",
  "deviceId": "pixelcompanion-01",
  "requestId": "req-1",
  "timestamp": "2026-01-01T00:00:00Z",
  "payload": {}
}
```

| Field | Type | Required | Notes |
|---|---|---|---|
| `protocolVersion` | integer | yes | Must be `1` |
| `type` | enum | yes | See Message types |
| `deviceId` | string | yes | Client/device id |
| `requestId` | string | no | Correlation id |
| `timestamp` | ISO-8601 string | no | Sender time |
| `payload` | object | yes | Type-specific object; `{}` when empty |

## Message types

### `REGISTER` (client -> runtime)

```json
{
  "protocolVersion": 1,
  "type": "REGISTER",
  "deviceId": "pixelcompanion-01",
  "requestId": "req-1",
  "payload": {
    "clientType": "SIMULATED",
    "model": "Pixel Companion Studio",
    "firmwareVersion": "sim-1"
  }
}
```

`clientType` is `SIMULATED`, `ESP32`, or `STUDIO_UI` (product runtime).

### `REGISTER_ACK` (runtime -> client)

```json
{
  "protocolVersion": 1,
  "type": "REGISTER_ACK",
  "deviceId": "pixelcompanion-01",
  "requestId": "req-1",
  "payload": { "accepted": true, "detail": "registered as SIMULATED" }
}
```

Also used as acknowledgement for `UNREGISTER`, with `detail: "unregistered"`.

### `COMMAND` (client -> runtime)

```json
{
  "protocolVersion": 1,
  "type": "COMMAND",
  "deviceId": "pixelcompanion-01",
  "payload": { "action": "VOLUME_UP", "commandId": "cmd-..." }
}
```

Runtime applies routing/validation and emits command lifecycle + observed state updates.

### `HEARTBEAT` / `HEARTBEAT_ACK`

Heartbeat every 15 seconds. Runtime marks disconnected/stale after timeout.

### `STATE_UPDATE` / `NOW_PLAYING_UPDATE` (runtime -> client)

Carry observed playback snapshot. Product runtime adds `stateRevision` and observed timestamp metadata.

### `DEVICE_STATE` (runtime -> client)

Connection/presence state for a client/device.

### `RESYNC` (client -> runtime)

Requests current device/runtime state and latest observed playback.

### `UNREGISTER` (client -> runtime)

Graceful disconnect.

### `ERROR` (runtime -> client)

```json
{
  "protocolVersion": 1,
  "type": "ERROR",
  "deviceId": "pixelcompanion-01",
  "requestId": "req-1",
  "payload": { "code": "COMMAND_REJECTED", "message": "...", "details": null }
}
```

Error codes include: `MALFORMED_MESSAGE`, `UNSUPPORTED_PROTOCOL`, `INVALID_DEVICE_ID`, `INVALID_MESSAGE_TYPE`, `UNSUPPORTED_MESSAGE_TYPE`, `MISSING_PAYLOAD`, `INVALID_PAYLOAD`, `COMMAND_REJECTED`, `INTERNAL_ERROR`, `VALIDATION_FAILED`, `DEVICE_NOT_FOUND`, `NOT_IMPLEMENTED`, plus product-runtime codes in `contracts.md` (`AUTH_REQUIRED`, `NO_BRIDGE`, `NO_PLAYER`, `COMMAND_TIMEOUT`, `DUPLICATE_COMMAND`, `INVALID_STATE_SEQ`).

## Actions

| Action | Effect |
|---|---|
| `PLAY` | Start playback |
| `PAUSE` | Pause playback |
| `TOGGLE_PLAY` | Toggle play/pause |
| `NEXT` | Next track |
| `PREVIOUS` | Previous track |
| `VOLUME_UP` | Increase volume by one step |
| `VOLUME_DOWN` | Decrease volume by one step |

## Bridge messages (extension <-> active runtime)

See [`messages.md`](../protocol/messages.md) and [`contracts.md`](contracts.md) for the full bridge contract, including command IDs, ACK lifecycle, state sequence, dedupe, and timeout rules.

## Connection and reconnection flow

1. Client opens `/ws/pixelpod`.
2. Client sends `REGISTER`.
3. Runtime replies `REGISTER_ACK`, `DEVICE_STATE`, current observed state.
4. Client sends `HEARTBEAT` every 15 seconds.
5. On disconnect/timeout, runtime marks disconnected and retains config/state.
6. Client reconnects, sends `REGISTER`, then `RESYNC`.
7. Runtime republishes current device and observed playback state.

## Status response

`GET /api/v1/status` returns runtime status. Java dev runtime currently returns the v0.1 shape (`provider`, `bridgeConnected`, `device`, `playback`, `connectedDevices`, `devices`, `controlledTab`, `lastCommandAck`). ESP32 product runtime will keep compatible fields where practical and add explicit runtime/bridge/observed command lifecycle fields as defined in `contracts.md`.

## Forward compatibility

- Unknown fields must be ignored.
- Unknown message types must be rejected with `UNSUPPORTED_MESSAGE_TYPE`.
- `protocolVersion` must be checked before processing payloads.
- Additive fields (`commandId`, `stateRevision`, `stateSeq`, auth metadata) must not break v1 clients.
