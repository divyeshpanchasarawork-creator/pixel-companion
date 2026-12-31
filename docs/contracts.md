# Pixel Pod Contracts (v1 draft)

This document freezes the boundaries between Pixel Pod components before ESP32 product firmware expands. The goal is one command path, one runtime owner, and no provider-specific logic in firmware.

## Roles / source of truth

- **ESP32 runtime (product):** owns Wi-Fi/device config, pairing, command routing, command lifecycle, canonical observed playback cache, Studio hosting, and bridge session state.
- **Browser extension (bridge):** owns music-provider integration (YouTube Music now, others later), tab control, DOM/media observation, and command execution against the player.
- **Studio UI:** renders runtime/observed state and issues commands; it never owns playback truth.
- **Java companion (Mac dev only):** simulation/test runtime. Not active in product mode. Only one runtime may control a player at a time.

## State model

- **Desired intent:** a command requested by Studio, REST, hardware button, or encoder. Represented by `commandId`.
- **Observed state:** what the extension actually saw in the player/tab after command execution or polling. Represented by `stateRevision` (runtime-applied) and `stateSeq` (bridge-observed sequence).
- **Rule:** command ACK != playback changed. Playback/UI updates happen from observed state.

## 1) Bridge contract (ESP32 <-> extension)

Transport: WebSocket `ws://pixelpod.local/ws/bridge/youtube-music` (or configured local IP). Local network only.

### Extension -> ESP32

```json
{ "protocolVersion": 1, "type": "BRIDGE_HELLO", "bridgeId": "ext-...", "extensionVersion": "0.3.0", "userAgent": "...", "source": "youtube-music", "capabilities": { "actions": ["PLAY","PAUSE","TOGGLE_PLAY","NEXT","PREVIOUS","VOLUME_UP","VOLUME_DOWN"] }, "auth": { "pairingToken": "..." } }
```

```json
{ "protocolVersion": 1, "type": "BRIDGE_STATE", "bridgeId": "ext-...", "stateSeq": 42, "observedAt": "2026-01-01T00:00:00Z", "controlledTab": { "id": 123, "title": "Song - YouTube Music", "auto": true }, "player": { "provider": "youtube-music", "tabId": 123, "title": "...", "artist": "...", "album": "...", "artworkUrl": "...", "playbackState": "PLAYING", "positionSeconds": 12, "durationSeconds": 214, "volume0_100": 50, "mediaKey": "..." }, "reason": null }
```

`player` may be `null` when no controllable player is observed. A null/missing `player` updates controlled-tab/session presence only and must not erase the last good observed playback snapshot unless `reason` explicitly indicates closure/staleness.

```json
{ "protocolVersion": 1, "type": "BRIDGE_ACK", "bridgeId": "ext-...", "commandId": "cmd-...", "action": "PLAY", "status": "EXECUTED", "receivedAt": "...", "completedAt": "...", "errorCode": null, "errorMessage": null, "observedStateSeq": 43 }
```

```json
{ "protocolVersion": 1, "type": "BRIDGE_PING", "ts": 1710000000000 }
{ "protocolVersion": 1, "type": "BRIDGE_PONG", "ts": 1710000000000 }
```

### ESP32 -> extension

```json
{ "protocolVersion": 1, "type": "BRIDGE_WELCOME", "runtimeId": "pixelpod-...", "fwVersion": "0.2.0", "accepted": true, "authRequired": true }
```

```json
{ "protocolVersion": 1, "type": "BRIDGE_COMMAND", "commandId": "cmd-...", "action": "TOGGLE_PLAY", "issuedAt": "...", "source": "studio", "expiresAt": "..." }
```

```json
{ "protocolVersion": 1, "type": "BRIDGE_PING", "ts": 1710000000000 }
{ "protocolVersion": 1, "type": "BRIDGE_PONG", "ts": 1710000000000 }
{ "protocolVersion": 1, "type": "BRIDGE_ERROR", "code": "AUTH_INVALID", "message": "...", "commandId": null }
```

### Bridge rules

- `commandId` is unique per command. Extension dedupes recent command IDs (LRU window) and returns `status:"DUPLICATE"` with no side effect.
- ACK statuses: `ACCEPTED` (received), `EXECUTED` (action attempted/observed), `FAILED`, `REJECTED`, `DUPLICATE`, `UNSUPPORTED`, `NO_PLAYER`.
- Runtime marks command timed out if no ACK within 3000 ms. No automatic retry for relative actions (`TOGGLE_PLAY`, `VOLUME_UP`, `VOLUME_DOWN`, `NEXT`, `PREVIOUS`); manual retry creates a new `commandId`.
- `stateSeq` is monotonic per bridge session. Runtime ignores stale sequences older than the last applied sequence for the active session.
- Heartbeat every 15s; bridge considered stale/disconnected after 45s without PONG/STATE.

## 2) Device/UI contract (Studio/local clients <-> ESP32)

Studio is served by ESP32 at `http://pixelpod.local/studio/`.

### HTTP

- `GET /api/v1/status`
  - returns runtime + bridge + observed playback + last command summary.
- `POST /api/v1/commands`
  - body: `{ "protocolVersion":1, "action":"PLAY", "commandId":"optional", "source":"studio" }`
  - returns command receipt: `{ "commandId":"...", "status":"QUEUED|FORWARDED|REJECTED|TIMEOUT|FAILED", "stateRevision": 12, "errorCode": null }`
  - does not claim playback changed.
- `GET /api/v1/now-playing`
  - returns observed playback snapshot or null.

Status shape (minimum):

```json
{
  "protocolVersion": 1,
  "serverTime": "...",
  "provider": "esp32-bridge",
  "bridgeConnected": true,
  "deviceId": "pixelpod-...",
  "connectedDevices": 1,
  "runtime": { "mode": "esp32-product", "runtimeId": "pixelpod-...", "fwVersion": "0.2.0", "pairingRequired": true },
  "bridge": { "connected": true, "provider": "youtube-music", "lastSeenAt": "...", "controlledTab": { "id": 123, "title": "...", "auto": true } },
  "device": { "state": "CONNECTED", "clientType": "ESP32", "connectedAt": "...", "lastSeenAt": "..." },
  "playback": { "song": { "id": "...", "title": "...", "artist": "...", "album": "...", "durationSeconds": 2, "artworkUrl": "...", "positionSeconds": 1 }, "playbackState": "PLAYING", "volume": 50, "positionSeconds": 1, "updatedAt": "...", "stateRevision": 12, "stateSeq": 42 },
  "devices": [],
  "controlledTab": { "id": 123, "title": "...", "auto": true },
  "lastCommandAck": null,
  "command": { "last": { "commandId": "cmd-...", "action": "PLAY", "source": "api", "status": "EXECUTED", "errorCode": null, "requestedAt": "...", "ackedAt": "..." } }
}
```

`playback` keeps the Studio v0.1 shape (`song`, `volume`, `updatedAt`) and adds `stateRevision`/`stateSeq`. `lastCommandAck` also preserves the Java dev shape (`ok`, `error`, `requestId`) when an ACK exists.

### WebSocket `/ws/pixelpod`

Uses the existing v1 envelope where practical for Studio compatibility:

```json
{ "protocolVersion":1, "type":"REGISTER|HEARTBEAT|COMMAND|RESYNC|UNREGISTER", "deviceId":"studio-ui", "requestId":"...", "timestamp":"...", "payload":{} }
```

Runtime emits: `REGISTER_ACK`, `HEARTBEAT_ACK`, `STATE_UPDATE`, `DEVICE_STATE`, `COMMAND_ACK`, `ERROR`. `NOW_PLAYING_UPDATE` is reserved for future split state/now-playing publication and is not emitted by the first ESP32 slice.

`STATE_UPDATE` carries observed playback and `stateRevision`. `COMMAND_ACK` carries command lifecycle (`QUEUED|FORWARDED|ACCEPTED|EXECUTED|FAILED|REJECTED|TIMEOUT|DUPLICATE`).

## 3) Provider contract (extension internal)

ESP32 never sees provider-specific selectors/URLs. The extension maps generic commands to provider adapters.

```ts
interface MusicProvider {
  id: 'youtube-music' | 'spotify' | string;
  matches(url: string): boolean;
  getObservedState(tabId: number): Promise<ObservedPlayerState | null>;
  execute(action: PlayerAction, tabId: number, commandId: string): Promise<ProviderAck>;
}
```

`ProviderAck` is internal to extension and is translated to `BRIDGE_ACK`.

## Command lifecycle

1. Input (Studio/REST/button/encoder) -> runtime command router.
2. Runtime validates action/auth/runtime state, assigns `commandId`, stores desired intent.
3. Runtime forwards `BRIDGE_COMMAND` to connected bridge.
4. Extension dedupes by `commandId`, executes provider action, returns `BRIDGE_ACK`.
5. Extension reports observed `BRIDGE_STATE` (may be immediate and/or later).
6. Runtime applies monotonic observed state and emits `STATE_UPDATE`/status changes.

## Error codes

`AUTH_REQUIRED`, `AUTH_INVALID`, `PAIRING_REQUIRED`, `UNSUPPORTED_ACTION`, `NO_BRIDGE`, `NO_PLAYER`, `COMMAND_TIMEOUT`, `DUPLICATE_COMMAND`, `INVALID_STATE_SEQ`, `INVALID_PAYLOAD`, `INTERNAL_ERROR`.

## Security baseline

- Pairing token stored in ESP32 NVS; required for bridge control in product mode.
- Same-origin Studio API; `POST /api/v1/commands` requires an exact same-origin `Origin` and `application/json` content type, and cross-origin preflight is rejected. Setup `POST /save` is allowed only in `PodMode::SETUP` with an exact same-origin `Origin` and `application/x-www-form-urlencoded` content type. A separate session token is deferred until Studio accounts exist.
- Pairing token is 32 hex characters, generated on first boot, stored in NVS, compared in constant time, and rate-limited after repeated failures.
- WebSocket upgrade origin checks: device WS requires same-origin; bridge WS accepts local origins and extension origins, while the pairing token remains the authority.
- No cloud, no telemetry, no credentials stored beyond local Wi-Fi config and pairing material on device.
