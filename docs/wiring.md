# Wiring & Bring-up (ESP32-WROOM-32 38-pin + ST7735R)

## Shopping list (dev kit)
| Qty | Item | Notes |
|---|---|---|
| 1 | ESP32-WROOM-32 DevKit, 38-pin | Must expose GPIO32 & GPIO33 (30-pin boards don't) |
| 1 | 1.8" ST7735R 128x160 SPI 8-pin TFT | 3.3V-5V with onboard level shifting preferred; headers soldered preferred |
| 1 | Half-size breadboard (>= 30 rows) | |
| 5 | 6x6mm momentary tactile buttons (NO) | Prev / Play-Pause / Next / Vol- / Vol+ |
| 1 | USB-A to Micro-USB **data** cable | If board has Micro-USB |
| 1 | USB-A to USB-C **data** cable | Works with USB-C boards even when CC resistors are non-standard |
| 1 | Male-to-male Dupont jumper wires (~20) | TFT female header / positioning / probing |
| 1 | 2.54mm male pin header strip | Only if TFT ships unsoldered |

Solid 22 AWG wire works well for breadboard-to-breadboard and ESP32-to-rail connections. No resistors (`INPUT_PULLUP` to GND) and no level shifter needed when the TFT accepts 3.3V logic.

USB-C to USB-C cables (Apple/Samsung) can fail to power cheap USB-C ESP32 boards with incorrect CC termination; USB-A to USB-C supplies VBUS unconditionally. Charge-only cables do not work for flashing.

## TFT wiring (8-pin ST7735R)
Map by **silkscreen label**, not physical pin order - sellers reorder these headers.

| TFT pin | ESP32 pin | Function |
|---|---|---|
| VCC | 3V3 | Power (not VIN/5V) |
| GND | GND | Ground |
| LED / BL | GPIO17 | Backlight (`HIGH` = on) |
| SCK / SCL | GPIO18 | SPI clock (`PIN_TFT_SCLK`) |
| SDA / MOSI | GPIO23 | SPI data (`PIN_TFT_MOSI`) |
| A0 / DC | GPIO4 | Data/command (`PIN_TFT_DC`) |
| RST / RES | GPIO16 | Reset (`PIN_TFT_RST`) |
| CS | GPIO5 | Chip select (`PIN_TFT_CS`) |

MISO (GPIO19) is unused by the TFT. All GPIOs are defined in `firmware/esp32/include/config.h`.

## Button wiring
Each momentary button connects one leg to the GPIO and the other leg to the common GND rail (`INPUT_PULLUP`, no external resistor).

| Button | ESP32 pin | Command |
|---|---|---|
| PREV | GPIO25 | `PREVIOUS` |
| PLAY | GPIO26 | `TOGGLE_PLAY` |
| NEXT | GPIO27 | `NEXT` |
| VOL- | GPIO32 | `VOLUME_DOWN` |
| VOL+ | GPIO33 | `VOLUME_UP` |

These pins avoid ESP32 boot-strapping pins (GPIO0/2/12/15), so wiring cannot cause boot failures. Holding PREV + NEXT together for ~8 seconds clears saved Wi-Fi (only while connected to Wi-Fi).

## Assembly order
1. Keep USB disconnected while wiring.
2. Solder 2.54mm headers onto the TFT if unsoldered; confirm ESP32 headers are soldered.
3. Seat the ESP32 across the breadboard center gap.
4. Wire TFT GND and VCC first, then SPI/control pins, then LED/BL.
5. Wire a shared GND rail and the 5 buttons to it.
6. Visually check for VCC-to-GND shorts and confirm the board has GPIO32/33.
7. Connect USB to the laptop (direct port, not an unpowered hub).

Laptop USB power is sufficient. If Wi-Fi TX causes brownout resets, power the TFT from a separate regulated 5V source with shared GND or add bulk capacitance across 3V3/GND.

## Flash (VS Code / PlatformIO in `firmware/esp32`)
1. `esp32dev-tft -> General -> Build` (default env = ST7735R).
2. `esp32dev-tft -> Platform -> Upload Filesystem Image` (LittleFS = Studio assets; required for `/studio/`).
3. `esp32dev-tft -> General -> Upload` (115200 baud).
4. `Platform -> Monitor` (115200) for boot log, setup AP name, URL, and pairing token.

CLI equivalent:
```bash
pio run -e esp32dev-tft
pio run -e esp32dev-tft -t uploadfs
pio run -e esp32dev-tft -t upload
pio device monitor -b 115200
```

For the SSD1306 OLED alternate, use `-e esp32dev`; for ESP32-S3, use `-e esp32s3-tft` or `-e esp32s3`. Upload both firmware and LittleFS image.

## Bring-up checklist
1. **Display:** backlight on, "Pixel Pod" header + Wi-Fi/bridge/Studio icons at top-right, status block. Now-playing appears only 15 seconds after boot and once a track is observed.
2. **TFT variant:** if colors are inverted/washed or image is offset, set `PIXELPOD_TFT_TAB` build flag (`0` green, `1` red, `2` black, default `2`) in `platformio.ini`, rebuild and reflash. Verify portrait 128x160 and no title/artist overlap.
3. **Buttons:** press each; with no bridge paired they still forward commands, and VOL+/VOL- shows the transient ~1200ms volume popup.
4. **Wi-Fi setup:** join `PIXELPOD-SETUP-XXXX`, open `http://192.168.4.1`, copy the 16-char pairing token, enter home Wi-Fi credentials, save. Reconnect laptop to home Wi-Fi; pod shows Ready + token for 15s.
5. **Studio:** `http://pixelpod.local/studio/` and `http://pixelpod.local/api/v1/status`. If mDNS fails, use the IP from the serial monitor and `ws://<IP>/ws/bridge/youtube-music` in extension settings.
6. **Bridge:** load `browser-extension/` unpacked in Chrome; set bridge URL `ws://pixelpod.local/ws/bridge/youtube-music` (default) and paste the pairing token.
7. **Playback:** open `https://music.youtube.com`, play a track with album art. Check header bridge icon, 84x84 center-cropped HTTPS artwork (or "NO ART" placeholder), scrolling title/artist, equalizer, times/progress, and Studio icon when Studio is open.
8. **End-to-end buttons:** test PREV, PLAY, NEXT, VOL-, VOL+ against real playback. Run only one runtime at a time (do not run the Java companion simultaneously).

## Troubleshooting
| Symptom | First check |
|---|---|
| Blank display | VCC to 3V3 (not 5V/VIN), LED to GPIO17, CS/DC/RST/MOSI/SCK, `displayOk` in serial log |
| Inverted/washed colors, shifted image | `PIXELPOD_TFT_TAB` (`0` / `1` / `2`) |
| Board not powering / not detected | C-to-C CC termination issue; use USB-A to USB-C or USB-A to Micro-USB **data** cable |
| No setup AP | Serial log, NVS config, hold PREV + NEXT ~8s to clear Wi-Fi |
| Studio 404 | Run `uploadfs` to write the LittleFS image |
| Bridge stays disconnected | Exact pairing token, same Wi-Fi, "Bridge client connected" in serial log |
| "NO ART" | HTTPS cert / artwork host allowlist (`isAllowedArtworkHost`), serial log |
| Buttons ignored | GPIO-to-GND wiring, GPIO32/33 present on board, Wi-Fi connected (buttons handled only in READY) |
