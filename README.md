# Pixel Companion

Local desktop companion for a Pixel-style ESP32 music controller.

## What it is
- `companion/`: Java 21 + Spring Boot backend (local API + WebSocket)
- `studio/`: static web UI served by the backend at `/studio/`
- `browser-extension/`: optional local bridge for YouTube Music tab control/state
- `docs/protocol.md`: device/backend protocol
- `firmware/esp32/`: firmware placeholder

## Privacy / storage
- No accounts, no analytics, no cloud backend.
- The backend stores state in memory only.
- The UI stores no user data (no localStorage/cookies).
- The browser extension stores only the local bridge URL in `chrome.storage.local`.

## Run
Requirements: Java 21.

```bash
cd companion
../mvnw spring-boot:run
```

Open: `http://127.0.0.1:7123/studio/`

## Config
Environment variables:
- `PIXELCOMPANION_PORT` (default `7123`)
- `PIXELCOMPANION_BIND` (default `127.0.0.1`)
- `PIXELCOMPANION_PROVIDER` (`simulated` or `youtube-music-bridge`, default `simulated`)

## YouTube Music bridge (optional)
1. Run companion with `PIXELCOMPANION_PROVIDER=youtube-music-bridge`.
2. Load `browser-extension/` as an unpacked extension in Chrome.
3. Open `https://music.youtube.com` and play a track.
4. The extension connects only to a local `ws://localhost:7123/ws/bridge/youtube-music` URL.

## Hardware / ESP32
See `docs/hardware-plan.md` for ESP32 + display + button/encoder plan and LAN deployment steps.

## Tests
```bash
./mvnw -q -pl companion test
cd studio && npm test
```
