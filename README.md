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

## Run (easy)
Requirements: Java 21.

- Double-click `Start Pixel Pod.command` (macOS), or run:
```bash
./mvnw -pl companion spring-boot:run
```
- Studio opens at: `http://127.0.0.1:7123/studio/`

## Run without Terminal (macOS)
- Install once: `./scripts/install-macos-launchagent.sh`
- Starts at login and restarts automatically.
- Check status: `launchctl print gui/$(id -u)/com.pixelcompanion.studio`
- Stop: `launchctl bootout gui/$(id -u)/com.pixelcompanion.studio`
- Restart: `launchctl kickstart -k gui/$(id -u)/com.pixelcompanion.studio`
- Uninstall: `./scripts/uninstall-macos-launchagent.sh`
- Output: `~/Library/Logs/PixelCompanion/companion.out.log`
- Errors: `~/Library/Logs/PixelCompanion/companion.err.log`

`Start Pixel Pod.command` opens Studio without starting a second copy when the background service is installed.

## Config
Environment variables:
- `PIXELCOMPANION_PORT` (default `7123`)
- `PIXELCOMPANION_BIND` (default `127.0.0.1`)
- `PIXELCOMPANION_PROVIDER` (`simulated` or `youtube-music-bridge`; backend default `simulated`, bundled Mac scripts default `youtube-music-bridge`)

## YouTube Music bridge (end-user)
1. Run companion with `PIXELCOMPANION_PROVIDER=youtube-music-bridge`.
2. Open `chrome://extensions`, enable Developer mode, click **Load unpacked**, select `browser-extension/`.
3. Open Studio: `http://127.0.0.1:7123/studio/`.
4. Open `https://music.youtube.com` and play a track.

The extension stores only the local bridge URL on this device (`chrome.storage.local`) and connects only to local `ws://127.0.0.1:7123/ws/bridge/youtube-music`.

## Hardware / ESP32
See `docs/hardware-plan.md` for ESP32 + display + button/encoder plan and LAN deployment steps.

## Tests
```bash
./mvnw -q -pl companion test
cd studio && npm test
```
