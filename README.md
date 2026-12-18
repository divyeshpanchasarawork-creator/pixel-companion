# Pixel Pod

Pixel Pod is a local music-companion project (ESP32 device + desktop Studio + browser bridge).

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
- The browser extension stores only the local bridge URL and optional manual YouTube Music tab selection in `chrome.storage.local`.

## Run (Mac testing)
Requirements: Java 21.

- Double-click `Start Pixel Pod.command` (macOS).
- It runs the local companion in the foreground with the YouTube Music bridge provider.
- Studio opens automatically at: `http://127.0.0.1:7123/studio/`
- Press `Ctrl+C` in Terminal to stop it.

No install, background service, or LaunchAgent is needed. To run manually with the simulated provider:

```bash
./mvnw -pl companion spring-boot:run
```

## Config
Environment variables:
- `PIXELCOMPANION_PORT` (default `7123`)
- `PIXELCOMPANION_BIND` (default `127.0.0.1`)
- `PIXELCOMPANION_PROVIDER` (`simulated` or `youtube-music-bridge`; backend default `simulated`, `Start Pixel Pod.command` defaults to `youtube-music-bridge`)

## YouTube Music bridge
1. Double-click `Start Pixel Pod.command`, or run with `PIXELCOMPANION_PROVIDER=youtube-music-bridge`.
2. Open `chrome://extensions`, enable Developer mode, click **Load unpacked**, select `browser-extension/`.
3. Studio opens at `http://127.0.0.1:7123/studio/`.
4. Open `https://music.youtube.com` and play a track.

The extension stores only the local bridge URL and optional manual YouTube Music tab selection in `chrome.storage.local`, and connects only to approved local bridge URLs.

## Hardware / ESP32
See `docs/hardware-plan.md` for ESP32 + display + button/encoder plan and LAN deployment steps.

## Tests
```bash
./mvnw -q -pl companion test
cd studio && npm test
```
