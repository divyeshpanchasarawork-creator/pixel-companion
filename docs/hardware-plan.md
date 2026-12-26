# Hardware / Product Plan

## Product mode (target)

Pixel Pod is an ESP32 device that owns the local runtime.

- ESP32 hosts Studio at `http://pixelpod.local/studio/`.
- ESP32 exposes local API/WebSocket endpoints for Studio and the bridge.
- ESP32 owns desired-command routing, command lifecycle, pairing/config, and canonical observed playback cache.
- The Chrome extension runs only in the browser and connects to the ESP32 bridge WebSocket; it observes/controls the YouTube Music tab.
- Java companion is **Mac test mode only** (dev/simulation). It is not required in normal product use.
- Only one active runtime may control a player at a time.

## Mac test mode (current dev path)

- Double-click `Start Pixel Pod.command` (or run Maven) to start Java companion on `127.0.0.1:7123`.
- Studio: `http://127.0.0.1:7123/studio/`.
- Extension bridge URL: `ws://127.0.0.1:7123/ws/bridge/youtube-music`.
- Use this mode for fast UI/protocol iteration before flashing firmware.

## ESP32 product responsibilities

- Wi-Fi setup portal (`PixelPod-Setup-XXXX`, `192.168.4.1`) and NVS-stored Wi-Fi credentials.
- mDNS `pixelpod.local`.
- Serve Studio static assets from LittleFS (`/studio/`).
- HTTP API: `/api/v1/status`, `/api/v1/commands`, `/api/v1/now-playing`.
- WS `/ws/pixelpod` for Studio/device clients.
- WS `/ws/bridge/youtube-music` for browser extension bridge.
- Command router: Studio, REST, and physical buttons all produce the same command envelope.
- Observed-state cache: apply only bridge-observed playback state (ACK is not playback truth).
- Portrait display UI, button controls, and local controls.
- ST7735R build fetches allowed YouTube/Google CDN album art over pinned HTTPS trust anchors and center-crops it to 84x84.

## Command/state model

- Inputs create desired commands (`commandId`, action, source, expiry).
- Runtime forwards command to bridge when connected.
- Bridge ACK reports acceptance/execution/failure.
- Bridge STATE reports observed player state; runtime applies monotonic state revisions.
- No automatic retry for relative actions (toggle/volume/next/previous); manual retry creates a new commandId.

## Hardware (v1)

- MCU: ESP32-S3 DevKitC or ESP32-WROOM-32 dev board.
- Displays: both are supported in portrait orientation.
  - Default: Robocraze 1.8" ST7735R TFT, 128x160, SPI, real album art center-cropped to 84x84.
  - Alternate: SSD1306 128x64 OLED, I2C, rotated to 64x128 portrait, no art decode.
- Inputs: 5 buttons (Prev/Play/Next/Vol-/Vol+), no rotary encoder.
- Power: USB 5V for dev; product path needs enclosure + protected LiPo/charge/power switch.

Pin defaults are defined in `firmware/esp32/include/config.h`. ESP32 DevKit 38-pin TFT wiring: VCC->3V3, GND->GND, CS->GPIO5, RST->GPIO16, A0/DC->GPIO4, SDA/MOSI->GPIO23, SCK->GPIO18, LED->GPIO17. Buttons to GND (INPUT_PULLUP): PREV->GPIO25, PLAY->GPIO26, NEXT->GPIO27, VOL-->GPIO32, VOL+->GPIO33.

### Display layouts

- ST7735R: header `(4,2,120,12)`, art `(22,14,84,84)`, title `(4,102,120,16)`, artist `(4,120,120,14)`, equalizer `(116,123)`, times `(4,136,120,8)`, progress `(4,150,120,2)`, transient volume overlay `(8,144,112,14)`.
- SSD1306 compact portrait: rotated 64x128, same hierarchy scaled down, title/artist roll when too long.
- Studio simulation provides both display options under the virtual pod and defaults to ST7735R.
- Measure the actual TFT module before cutting an enclosure; listing says PCB 62x38 mm while active area is about 28.03x35.04 mm.

## Firmware milestones

1. **Foundation:** PlatformIO, AsyncWebServer/AsyncTCP, LittleFS, Wi-Fi setup, NVS, mDNS, portrait display boot states.
2. **Bridge slice:** extension connects to `/ws/bridge/youtube-music`; HELLO/PING/PONG/STATE handled; Studio/status shows bridge connected.
3. **Command slice:** one command end-to-end (`TOGGLE_PLAY`) with commandId, ACK timeout, and observed state update.
4. **Studio hosting:** production Studio assets gzipped in LittleFS; `/studio/` served by ESP32.
5. **Device API:** `/api/v1/status`, `/api/v1/commands`, `/api/v1/now-playing`, `/ws/pixelpod` for Studio.
6. **Hardware controls:** 5 buttons routed through command router (including VOL-/VOL+); both display builds render observed state with rolling long titles.
7. **Hardening:** pairing/auth, reconnect, stale-state protection, heap/WS buffer checks, no secrets/telemetry.

## Testing constraints

- Studio/companion checks available locally: `cd studio && npm test`, `./mvnw -q -pl companion test`.
- Firmware compile/upload requires PlatformIO and board access. TFT: `pio run -e esp32dev-tft`, `pio run -e esp32dev-tft -t upload`, `pio run -e esp32dev-tft -t uploadfs`. OLED: use `-e esp32dev`.
- Manual integration requires real ESP32 + Wi-Fi + Chrome extension + YouTube Music tab.
- Manual display checks: tab/color offset, portrait rotation, SPI/I2C pins, artwork crop/fetch, and enclosure measurements.
