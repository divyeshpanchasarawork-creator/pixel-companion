# Hardware / Deployment Plan

## Current implementation
Firmware skeleton is in `firmware/esp32/` (PlatformIO). It provides Wi-Fi setup portal (AP `PixelPod-Setup-XXXX` at `192.168.4.1`), saves Wi-Fi locally in NVS, reconnects on boot, mDNS `pixelpod.local`, and exposes the bridge WebSocket at `ws://pixelpod.local/ws/bridge/youtube-music` on port 80. OLED + 3 buttons + encoder wiring/pins are in `firmware/esp32/include/config.h`. The Chrome extension now connects to `pixelpod.local` by default (settings allow local IP fallback).

## Target setup
- ESP32 (with display + buttons/encoder) connects over Wi-Fi to the companion running on your laptop.
- Companion is the source of truth for commands/state; ESP32 is a client.
- Music source for v1: YouTube Music bridge (browser extension) or simulated provider.

## Deploy companion on laptop
1. Install Java 21.
2. Run:
   ```bash
   PIXELCOMPANION_PROVIDER=youtube-music-bridge ./mvnw -pl companion spring-boot:run
   ```
3. Find laptop LAN IP (same Wi-Fi as ESP32), e.g. `192.168.1.20`.
4. Studio: `http://<laptop-ip>:7123/studio/`
5. ESP32 connects to:
   - WS: `ws://<laptop-ip>:7123/ws/pixelpod`
   - Status (optional fallback): `http://<laptop-ip>:7123/api/v1/status`

Notes:
- Default bind is `127.0.0.1` for local-only safety. For ESP32 on LAN, run with `PIXELCOMPANION_BIND=0.0.0.0` (trusted network only).
- No auth is implemented yet; keep it on trusted home Wi-Fi only.

## ESP32 firmware responsibilities
- Maintain Wi-Fi + WS connection; auto-reconnect with backoff.
- Send `REGISTER` on connect (`clientType: "ESP32"`), then periodic `HEARTBEAT`.
- On WS disconnect, show disconnected state and keep retrying.
- Send `COMMAND` messages for button actions.
- Render `STATE_UPDATE` / `NOW_PLAYING_UPDATE` payloads.
- If WS drops, poll `GET /api/v1/status` as fallback (optional).

## Suggested hardware (v1)
- MCU: ESP32-S3 DevKitC (or ESP32-WROOM-32) with USB power.
- Display (pick one):
  - 1.3" SH1106/SSD1306 OLED (I2C, simplest) — good for title/artist/progress.
  - 1.9"/2.0" ST7789 TFT (SPI, richer UI) — better for artwork/colors later.
- Controls:
  - 3 buttons: Prev / Play-Pause / Next (GPIO + debounce).
  - 1 rotary encoder with push switch: volume up/down + mute/toggle.
- Power: 5V USB; add 100uF bulk cap near display if using TFT.
- Enclosure: small desk case with front-facing screen/buttons.

## Pin planning (example, adjust per board)
- I2C OLED: SDA=GPIO8, SCL=GPIO9 (ESP32-S3 common), 3.3V/GND.
- Buttons: GPIO4/5/6 to GND, internal pull-ups enabled.
- Encoder: A=GPIO7, B=GPIO15, SW=GPIO16, internal pull-ups.
- Keep SPI pins reserved if moving to TFT later.

## Display/UI plan
- Main screen: track title (scroll if long), artist, play/pause icon, progress bar, volume bar, connection icon.
- States: Connecting Wi-Fi / Connecting server / Connected / Bridge waiting.
- Refresh: event-driven on WS updates; 1s local progress tick only while playing.
- Keep UI text-only for OLED v1; add artwork/animations only on TFT.

## Volume/component behavior
- Encoder rotation: send `VOLUME_UP`/`VOLUME_DOWN` (debounced, rate-limited).
- Optional: batch fast rotations into fewer commands.
- Push button: `TOGGLE_PLAY` (or mute when implemented).
- Show local optimistic volume change, then confirm with backend state.

## Milestones
1. Breadboard: ESP32 + OLED + 3 buttons; WS connect/register/heartbeat.
2. Controls: button commands + state render.
3. Add encoder volume + enclosure.
4. Hardening: reconnect/backoff, LAN bind config, OTA update (optional).
