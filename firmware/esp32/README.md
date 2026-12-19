# Pixel Pod Firmware (ESP32)

Flash-once firmware for Pixel Pod. After flashing, the user only:
1. Turns Pixel Pod on
2. Connects it to Wi-Fi once (setup screen/page)
3. Installs Pixel Companion Bridge extension (one-time)
4. Opens YouTube Music and plays

No terminal needed after flash.

## What this firmware does
- Boots into Wi-Fi setup mode when no Wi-Fi is saved.
- Creates setup Wi-Fi `PixelPod-Setup-XXXX` and a setup page at `http://192.168.4.1`.
- Saves Wi-Fi credentials locally on the ESP32 only (NVS). No cloud/account.
- Reconnects to Wi-Fi automatically on power-on.
- Product runtime target (active development):
  - serves Studio at `http://pixelpod.local/studio/`
  - hosts bridge WebSocket: `ws://pixelpod.local/ws/bridge/youtube-music`
  - hosts device API/WebSocket for Studio (`/api/v1/*`, `/ws/pixelpod`)
- Shows status on a small SSD1306 OLED and routes button/encoder actions through the same command path.

Current firmware in this folder is a bridge/runtime skeleton; Studio hosting and full command lifecycle are being implemented per `../../docs/contracts.md`.

## Hardware (v1 dev kit)
- ESP32 dev board (ESP32 DevKit / ESP32-S3 dev board)
- SSD1306 128x64 OLED (I2C)
- 3 buttons: Prev / Play-Pause / Next
- 1 rotary encoder (A/B + press) for volume / play-pause
- Optional LiPo + charger/power switch (for portable use)

### Default pins
Defined in `include/config.h`.

ESP32 DevKit (`esp32dev`):
- I2C: SDA=21, SCL=22
- Buttons: PREV=25, PLAY=26, NEXT=27 (to GND, INPUT_PULLUP)
- Encoder: A=32, B=33, SW=14 (to GND, INPUT_PULLUP)

ESP32-S3 (`esp32s3` env): SDA=8 SCL=9, PREV=4 PLAY=5 NEXT=6, ENC A=7 B=15 SW=16.

Adjust pins in `include/config.h` to match your wiring.

## Flash once (PlatformIO)
1. Install VS Code + PlatformIO extension (or PlatformIO CLI).
2. Open `firmware/esp32`.
3. Connect ESP32 by USB.
4. Build + upload:
   ```bash
   pio run -e esp32dev -t upload
   pio device monitor -b 115200
   ```
   For ESP32-S3: use `-e esp32s3`.

## First-time setup (user)
1. Power on Pixel Pod.
2. On phone/laptop, connect to Wi-Fi `PixelPod-Setup-XXXX`.
3. Open `http://192.168.4.1` (captive page may open automatically).
4. Enter home Wi-Fi name/password and save.
5. Pod restarts and connects to home Wi-Fi. OLED shows Ready.

## Normal use (product target)
1. Turn Pixel Pod on.
2. On computer (same Wi-Fi), install/load Pixel Companion Bridge extension.
3. Open `https://music.youtube.com` and play.
4. Extension connects to `ws://pixelpod.local/ws/bridge/youtube-music` automatically.
5. Open Studio at `http://pixelpod.local/studio/`.

## Reset Wi-Fi
- Hold **Prev + Next** buttons together for ~8 seconds. Pod clears saved Wi-Fi and restarts into setup mode.

## Notes / limits
- Pod and computer must be on the same Wi-Fi/network.
- The Chrome extension is still required (only Chrome can control the YouTube Music tab).
- For a real product, use a proper enclosure, protected LiPo, charge circuit/power switch, and production flashing/OTA.
