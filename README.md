# Pixel Pod

Pixel Pod is a local-first music companion: an ESP32 desk device + browser extension bridge + Studio web UI.

## Modes

- **Product mode (target):** ESP32 is the runtime. It serves Studio at `http://pixelpod.local/studio/`, exposes local API/WebSockets, and receives YouTube Music state/commands via the browser extension.
- **Mac test mode (dev):** Java companion runs locally for fast iteration. Studio is served at `http://127.0.0.1:7123/studio/`.

Only one runtime should be active at a time.

## What’s in this repo
- `firmware/esp32/`: ESP32 firmware (product runtime; in active development)
- `browser-extension/`: Chrome extension bridge for `music.youtube.com`
- `studio/`: static Studio UI
- `companion/`: Java 21 + Spring Boot local dev/test runtime
- `docs/contracts.md`: frozen bridge/device/provider contracts
- `docs/protocol.md`: protocol reference

## Privacy / storage
- No accounts, no analytics, no cloud backend.
- No telemetry and no user data collection.
- Extension stores only local bridge URL and optional controlled-tab selection in `chrome.storage.local`.
- ESP32 stores Wi-Fi/config locally on device (NVS) when firmware setup is used.

## Product setup (ESP32 path)
1. Flash ESP32 firmware from `firmware/esp32/`.
2. Connect Pixel Pod to Wi-Fi via its setup page.
3. Load `browser-extension/` unpacked in Chrome.
4. Open `https://music.youtube.com` and play a track.
5. Open Studio: `http://pixelpod.local/studio/`.

## Mac test mode
Requirements: Java 21.

```bash
./mvnw -pl companion spring-boot:run
# or
PIXELCOMPANION_PROVIDER=youtube-music-bridge ./mvnw -pl companion spring-boot:run
```

Or double-click `Start Pixel Pod.command` (macOS, YouTube bridge mode). Then set extension to **Use Mac test mode** (`ws://127.0.0.1:7123/ws/bridge/youtube-music`) and open `http://127.0.0.1:7123/studio/`.

## Tests
```bash
./mvnw -q -pl companion test
cd studio && npm test
```
