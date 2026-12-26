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
- Serves Studio from LittleFS at `http://pixelpod.local/studio/`.
- Hosts bridge WebSocket: `ws://pixelpod.local/ws/bridge/youtube-music`.
- Hosts device API/WebSocket for Studio (`/api/v1/*`, `/ws/pixelpod`).
- Requires a pairing token in `BRIDGE_HELLO`; token is generated on first boot and shown on the setup page and display.
- Supports two portrait display builds: ST7735R 128x160 TFT (default) and rotated SSD1306 64x128 OLED.
- ST7735R build fetches allowed YouTube/Google CDN album art over HTTPS, center-crops it to 84x84, and falls back to a placeholder.
- Routes button actions through the same command path on both display builds.
- Shows Wi-Fi, bridge, and Studio connection symbols on both display builds and in Studio simulation.

Static Studio assets are copied into `data/studio/` and uploaded to LittleFS separately from firmware.

## Hardware (v1 dev kit)
- ESP32 dev board (ESP32 DevKit / ESP32-S3 dev board)
- Display option A: Robocraze 1.8" ST7735R TFT, 128x160, SPI, portrait (default)
- Display option B: SSD1306 128x64 OLED, I2C, rotated to 64x128 portrait
- 5 buttons: Prev / Play-Pause / Next / Vol- / Vol+
- Optional LiPo + charger/power switch (for portable use)

The ST7735R module listing says PCB 62x38 mm; measure the actual board before cutting an enclosure. Active area is about 28.03x35.04 mm.

Full wiring table, cable notes, and bring-up checklist: `docs/wiring.md`.

### Default pins
Defined in `include/config.h`.

ESP32 DevKit 38-pin (`esp32dev` / `esp32dev-tft`):
- I2C: SDA=21, SCL=22
- TFT SPI (8-pin): LED/BL=17, SCK=18, SDA/MOSI=23, A0/DC=4, RST=16, CS=5, GND=GND, VCC=3V3
- Buttons (momentary to GND, INPUT_PULLUP): PREV=25, PLAY=26, NEXT=27, VOL-=32, VOL+=33

ESP32-S3 (`esp32s3` / `esp32s3-tft`): SDA=8 SCL=9, TFT CS=10 DC=14 RST=17 BL=18 SCLK=12 MOSI=11 MISO=13, PREV=4 PLAY=5 NEXT=6, VOL-=7, VOL+=15.

Adjust pins in `include/config.h` to match your wiring. If TFT colors/offsets are wrong, change `PIXELPOD_TFT_TAB` build flag (`0` green tab, `1` red tab, `2` black tab).

## Flash once (PlatformIO)
1. Install VS Code + PlatformIO extension (or PlatformIO CLI).
2. Open `firmware/esp32`.
3. Connect ESP32 by USB.
4. Build + upload (ST7735R default):
   ```bash
   pio run -e esp32dev-tft -t uploadfs
   pio run -e esp32dev-tft -t upload
   pio device monitor -b 115200
   ```
   For SSD1306 OLED: use `-e esp32dev`. For ESP32-S3: use `-e esp32s3-tft` or `-e esp32s3`. Upload firmware and LittleFS image both.

## First-time setup (user)
1. Power on Pixel Pod.
2. On phone/laptop, connect to Wi-Fi `PixelPod-Setup-XXXX`.
3. Open `http://192.168.4.1` (captive page may open automatically).
4. Enter home Wi-Fi name/password and save.
5. Copy the pairing token shown on the setup page (or device display on boot) into extension Settings.
6. Pod restarts and connects to home Wi-Fi. Display shows Ready and the token for the first 15 seconds.

## Normal use (product target)
1. Turn Pixel Pod on.
2. On computer (same Wi-Fi), install/load Pixel Companion Bridge extension.
3. Open `https://music.youtube.com` and play.
4. Extension connects to `ws://pixelpod.local/ws/bridge/youtube-music` with the saved pairing token.
5. Open Studio at `http://pixelpod.local/studio/`; it shows bridge connected when the extension is paired.

## Reset Wi-Fi
- Hold **Prev + Next** buttons together for ~8 seconds. Pod clears saved Wi-Fi and restarts into setup mode.

## Notes / limits
- Pod and computer must be on the same Wi-Fi/network.
- The Chrome extension is still required (only Chrome can control the YouTube Music tab).
- Studio simulation offers both portrait displays and a `Raw 1:1` view; use the selector under "Hardware simulation".
- Simulated controls use buttons (Prev, VOL−, Play/Pause, VOL+, Next); no swipe/wheel/rotary volume gesture.
- Long titles roll on the device and in the simulator. Long artist names roll in the simulator; on the device artist text uses the compact scrolling row. Volume appears in a transient popup on VOL+/VOL−; no persistent bar or numeric readout remains when idle.
- Manual hardware checklist: verify TFT tab/color offset, portrait rotation, SPI pins, 84x84 artwork crop, HTTPS artwork fetch, no title/artist overlap at 128x160, transient volume popup on VOL+/VOL−, Scaled 2x/Raw 1:1 Studio previews, Wi-Fi/bridge/Studio icon states (connected/connecting/disconnected), and physical module measurements before enclosure cuts.
- For a real product, use a proper enclosure, protected LiPo, charge circuit/power switch, and production flashing/OTA.
