# Protocol Messages

Canonical protocol reference: [`../docs/protocol.md`](../docs/protocol.md).

This file exists as the stable path for protocol contracts.

## Source of truth

- **Mac test mode (V0.1 dev):** Java Spring Boot companion (`companion/`) is the source of truth. The Chrome extension and Studio connect to it.
- **Pixel Pod product mode:** ESP32 firmware owns device state and exposes the bridge WebSocket for the Chrome extension. No Mac terminal/app required in normal use.
- Only one bridge runtime is active at a time. The Chrome extension must point to the active runtime.

## Bridge messages (extension <-> active runtime)

- `BRIDGE_HELLO` `{type, userAgent, source, version}`
- `BRIDGE_STATE` `{type, payload:{id,title,artist,album,artworkUrl,durationSeconds,positionSeconds,volume,playbackState}, controlledTab?:{id,title,auto}}`
- `BRIDGE_COMMAND` `{type, requestId, action}` where action is `PLAY|PAUSE|TOGGLE_PLAY|NEXT|PREVIOUS|VOLUME_UP|VOLUME_DOWN`
- `BRIDGE_ACK` `{type, requestId, action, ok, error?, observedState?}`

Runtime status API may also expose `controlledTab` and `lastCommandAck` for Studio/debugging.

Planned next: pairing token, heartbeat timeout, reconnect/resync semantics, explicit runtime mode field.
