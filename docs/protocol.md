# Pixel Companion Protocol v1

Pixel Companion uses one versioned JSON protocol for the Java companion, the simulator, and the future ESP32 firmware. The simulator does not use a simulation-only command path.

## Transports

| Transport | Endpoint | Purpose |
|---|---|---|
| HTTP | `POST /api/v1/commands` | Command submission from device or Studio |
| HTTP | `GET /api/v1/status` | Snapshot for debugging and fallback UI updates |
| HTTP | `GET /api/v1/now-playing` | Current playback snapshot |
| WebSocket | `/ws/pixelcompanion` | Registration, heartbeats, reconnection, state updates, errors |

All JSON timestamps use ISO-8601 UTC strings. Every command includes `protocolVersion: 1`.

## Command request

```json
{
  "protocolVersion": 1,
  "deviceId": "pixelcompanion-01",
  "action": "NEXT",
  "requestId": "7b1e4a2c"
}
```

| Field | Type | Required | Notes |
|---|---|---|---|
| `protocolVersion` | integer | yes | Must be `1` |
| `deviceId` | string | yes | Registered device identifier |
| `action` | enum | yes | See Actions |
| `requestId` | string | no | Correlates commands and logs |

Response is a `PlaybackSnapshot`:

```json
{
  "song": {
    "id": "trk-001",
    "title": "Neon Paper Moon",
    "artist": "The Lo-Fi Lanterns",
    "album": "Pastel Signals",
    "durationSeconds": 214,
    "artworkUrl": "(optional artwork URL)",
    "positionSeconds": 0
  },
  "playbackState": "PLAYING",
  "volume": 50,
  "positionSeconds": 0,
  "updatedAt": "2026-01-01T00:00:00Z"
}
```

## WebSocket envelope

Every WebSocket message uses this envelope:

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
| `deviceId` | string | yes | `pixelcompanion-01` for Studio simulator |
| `requestId` | string | no | Correlation id |
| `timestamp` | ISO-8601 string | no | Sender time |
| `payload` | object | yes | Type-specific object; `{}` when empty |

## Message types

### `REGISTER` (device → server)

Registers the device type and connection metadata.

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

`clientType` is `SIMULATED` or `ESP32`. The server creates the matching device implementation (`SimulatedDevice` or `Esp32Device`) and broadcasts `DEVICE_STATE`.

### `REGISTER_ACK` (server → device)

```json
{
  "protocolVersion": 1,
  "type": "REGISTER_ACK",
  "deviceId": "pixelcompanion-01",
  "requestId": "req-1",
  "payload": {
    "accepted": true,
    "detail": "registered as SIMULATED"
  }
}
```

Also used as the acknowledgement for `UNREGISTER`, with `detail: "unregistered"`.

### `COMMAND` (device → server)

WebSocket command submission. The REST endpoint accepts the same action values in a flat request body.

```json
{
  "protocolVersion": 1,
  "type": "COMMAND",
  "deviceId": "pixelcompanion-01",
  "payload": {
    "action": "VOLUME_UP"
  }
}
```

The server applies the command to the active `MusicProvider`, then broadcasts `STATE_UPDATE` and `NOW_PLAYING_UPDATE`.

### `HEARTBEAT` (device → server)

```json
{
  "protocolVersion": 1,
  "type": "HEARTBEAT",
  "deviceId": "pixelcompanion-01",
  "payload": {}
}
```

Devices should heartbeat at least every 15 seconds. The server marks a device disconnected after `pixelcompanion.heartbeat-timeout` without a heartbeat.

### `HEARTBEAT_ACK` (server → device)

```json
{
  "protocolVersion": 1,
  "type": "HEARTBEAT_ACK",
  "deviceId": "pixelcompanion-01",
  "payload": {
    "accepted": true,
    "detail": "alive"
  }
}
```

### `STATE_UPDATE` (server → device)

Published after commands and once per second while a device is connected.

```json
{
  "protocolVersion": 1,
  "type": "STATE_UPDATE",
  "deviceId": "pixelcompanion-01",
  "payload": {
    "song": {
      "id": "trk-002",
      "title": "Tiny Satellite (Midnight Radio Rework with an Extra Long Title)",
      "artist": "Mochi Static",
      "album": "Pocket Frequencies",
      "durationSeconds": 187,
      "artworkUrl": "assets/art-satellite.svg",
      "positionSeconds": 12
    },
    "playbackState": "PLAYING",
    "volume": 60,
    "positionSeconds": 12,
    "updatedAt": "2026-01-01T00:00:12Z"
  }
}
```

### `NOW_PLAYING_UPDATE` (server → device)

Same payload shape as `STATE_UPDATE`. Sent on registration, resync, and commands for clients that only need track metadata.

### `DEVICE_STATE` (server → device)

```json
{
  "protocolVersion": 1,
  "type": "DEVICE_STATE",
  "deviceId": "pixelcompanion-01",
  "payload": {
    "state": "CONNECTED",
    "clientType": "SIMULATED",
    "connectedAt": "2026-01-01T00:00:00Z",
    "lastSeenAt": "2026-01-01T00:00:05Z"
  }
}
```

`state` is `CONNECTED` or `DISCONNECTED`.

### `RESYNC` (device → server)

Requests current device state and playback state after reconnect.

```json
{
  "protocolVersion": 1,
  "type": "RESYNC",
  "deviceId": "pixelcompanion-01",
  "payload": {}
}
```

The server replies with `DEVICE_STATE`, `STATE_UPDATE`, and `NOW_PLAYING_UPDATE`.

### `UNREGISTER` (device → server)

```json
{
  "protocolVersion": 1,
  "type": "UNREGISTER",
  "deviceId": "pixelcompanion-01",
  "payload": {}
}
```

The server marks the device disconnected, broadcasts `DEVICE_STATE`, and acknowledges with `REGISTER_ACK`.

### `ERROR` (server → device)

```json
{
  "protocolVersion": 1,
  "type": "ERROR",
  "deviceId": "pixelcompanion-01",
  "requestId": "req-1",
  "payload": {
    "code": "COMMAND_REJECTED",
    "message": "Unsupported protocolVersion: 2",
    "details": null
  }
}
```

Error codes:

| Code | Meaning |
|---|---|
| `MALFORMED_MESSAGE` | JSON or envelope could not be parsed |
| `UNSUPPORTED_PROTOCOL` | `protocolVersion` is not `1` |
| `INVALID_DEVICE_ID` | Missing or blank `deviceId` |
| `INVALID_MESSAGE_TYPE` | Missing `type` |
| `UNSUPPORTED_MESSAGE_TYPE` | Server-only message sent by device |
| `MISSING_PAYLOAD` | `payload` object missing |
| `INVALID_PAYLOAD` | Payload does not match message type |
| `COMMAND_REJECTED` | Command invalid, unknown device, or protocol violation |
| `INTERNAL_ERROR` | Unexpected server failure |
| `VALIDATION_FAILED` | REST request failed Jakarta Validation |
| `DEVICE_NOT_FOUND` | REST command for an unregistered device |
| `NOT_IMPLEMENTED` | Integration exists only as a future-phase placeholder |

REST errors use the same code and message values in this shape:

```json
{
  "code": "VALIDATION_FAILED",
  "message": "Request validation failed",
  "timestamp": "2026-01-01T00:00:00Z",
  "requestId": null,
  "fieldErrors": {
    "action": "must not be null"
  }
}
```

## Actions

| Action | Effect |
|---|---|
| `PLAY` | Start playback |
| `PAUSE` | Pause playback |
| `TOGGLE_PLAY` | Toggle play/pause |
| `NEXT` | Advance to next track |
| `PREVIOUS` | Return to previous track |
| `VOLUME_UP` | Increase volume by 10, capped at 100 |
| `VOLUME_DOWN` | Decrease volume by 10, floored at 0 |

## Connection and reconnection flow

1. Device opens `/ws/pixelcompanion`.
2. Device sends `REGISTER`.
3. Server replies `REGISTER_ACK`, `DEVICE_STATE`, `STATE_UPDATE`, and `NOW_PLAYING_UPDATE`.
4. Device sends `HEARTBEAT` every 15 seconds.
5. If the WebSocket closes or a heartbeat timeout occurs, server emits `DEVICE_STATE` with `DISCONNECTED`.
6. Device reconnects, sends `REGISTER`, then `RESYNC`.
7. Server republishes current device and playback state.

Studio adds two explicit simulation controls:

- **Simulate network disconnect**: blocks HTTP and closes the WebSocket.
- **Disconnect WS**: drops only the WebSocket; HTTP polling remains available.

## Status response

`GET /api/v1/status` returns:

```json
{
  "protocolVersion": 1,
  "serverTime": "2026-01-01T00:00:00Z",
  "deviceId": "pixelcompanion-01",
  "device": {
    "state": "CONNECTED",
    "clientType": "SIMULATED",
    "connectedAt": "2026-01-01T00:00:00Z",
    "lastSeenAt": "2026-01-01T00:00:05Z"
  },
  "playback": {
    "song": {
      "id": "trk-001",
      "title": "Neon Paper Moon",
      "artist": "The Lo-Fi Lanterns",
      "album": "Pastel Signals",
      "durationSeconds": 214,
      "artworkUrl": "(optional artwork URL)",
      "positionSeconds": 5
    },
    "playbackState": "PLAYING",
    "volume": 50,
    "positionSeconds": 5,
    "updatedAt": "2026-01-01T00:00:05Z"
  },
  "connectedDevices": 1,
  "devices": []
}
```

## Forward compatibility

- Unknown fields must be ignored.
- Unknown message types must be rejected with `UNSUPPORTED_MESSAGE_TYPE`.
- `protocolVersion` must be checked before processing payloads.
- Phase 4 and Phase 5 integrations must reuse these message types and payloads unchanged.
