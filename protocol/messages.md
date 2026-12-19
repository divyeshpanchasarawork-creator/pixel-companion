# Protocol Messages

Canonical protocol reference: [`../docs/protocol.md`](../docs/protocol.md) and [`../docs/contracts.md`](../docs/contracts.md).

This file is the stable path for bridge message contracts.

## Source of truth

- **Mac test mode (dev):** Java Spring Boot companion (`companion/`) is the active runtime.
- **Pixel Pod product mode:** ESP32 firmware is the active runtime and serves Studio at `http://pixelpod.local/studio/`.
- **Browser extension:** bridge/provider adapter only; it executes generic commands and reports observed player state.
- Only one bridge runtime is active at a time. The extension must point to the active runtime.

## Bridge messages (extension <-> active runtime)

### Extension -> runtime

- `BRIDGE_HELLO`
  - `{ "protocolVersion":1, "type":"BRIDGE_HELLO", "bridgeId":"ext-...", "extensionVersion":"0.3.0", "userAgent":"...", "source":"youtube-music", "capabilities": { "actions": ["PLAY","PAUSE","TOGGLE_PLAY","NEXT","PREVIOUS","VOLUME_UP","VOLUME_DOWN"] }, "auth": { "pairingToken":"..." } }`
- `BRIDGE_STATE`
  - `{ "protocolVersion":1, "type":"BRIDGE_STATE", "bridgeId":"ext-...", "stateSeq":42, "observedAt":"...", "controlledTab": { "id":123, "title":"...", "auto":true }|null, "player": { "provider":"youtube-music", "tabId":123, "title":"...", "artist":"...", "album":"...", "artworkUrl":"...", "playbackState":"PLAYING|PAUSED|STOPPED|UNKNOWN", "positionSeconds":0, "durationSeconds":0, "volume0_100":50, "mediaKey":"..." }|null, "reason":"no-tab|no-player|tab-closed|stale|no-permission"? }`
- `BRIDGE_ACK`
  - `{ "protocolVersion":1, "type":"BRIDGE_ACK", "bridgeId":"ext-...", "commandId":"cmd-...", "action":"PLAY", "status":"ACCEPTED|EXECUTED|FAILED|REJECTED|DUPLICATE|UNSUPPORTED|NO_PLAYER", "receivedAt":"...", "completedAt":"...", "errorCode":null, "errorMessage":null, "observedStateSeq":43 }`
- `BRIDGE_PING` / `BRIDGE_PONG`
  - `{ "type":"BRIDGE_PING|BRIDGE_PONG", "ts": 1710000000000, "bridgeId":"ext-..."? }`

### Runtime -> extension

- `BRIDGE_WELCOME`
  - `{ "protocolVersion":1, "type":"BRIDGE_WELCOME", "runtimeId":"pixelpod-...", "fwVersion":"0.1.0", "accepted":true, "authRequired":false, "errorCode":null }`
- `BRIDGE_COMMAND`
  - `{ "protocolVersion":1, "type":"BRIDGE_COMMAND", "commandId":"cmd-...", "action":"PLAY|PAUSE|TOGGLE_PLAY|NEXT|PREVIOUS|VOLUME_UP|VOLUME_DOWN", "issuedAt":"...", "source":"studio|api|button|encoder|device", "expiresAt":"..." }`
- `BRIDGE_PING` / `BRIDGE_PONG`
- `BRIDGE_ERROR`
  - `{ "protocolVersion":1, "type":"BRIDGE_ERROR", "code":"...", "message":"...", "commandId":null }`

## Rules

- `BRIDGE_STATE` with `player:null` (or missing player payload in legacy runtimes) updates controlled-tab/session presence only; it must not overwrite the last good observed playback snapshot unless the reason indicates tab closed/stale.
- ACK means command accepted/executed/failed by the bridge. It is not playback truth.
- Playback truth changes only from observed `BRIDGE_STATE`.
- `commandId` is unique per command. Extension dedupes recent IDs and returns `DUPLICATE` with no side effect.
- No automatic retry for relative actions (`TOGGLE_PLAY`, volume steps, next/previous). Manual retry issues a new `commandId`.
- `stateSeq` is monotonic per bridge session; stale older sequences are ignored.
- Heartbeat: PING/PONG every 15s; stale after 45s.

## Compatibility notes

Current Mac-test implementation uses the v0.1 bridge fields (`BRIDGE_HELLO` without auth, `BRIDGE_STATE.payload`, `BRIDGE_ACK.ok`). New fields are additive; runtimes/extension should accept legacy v0.1 messages during migration.
