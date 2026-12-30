#pragma once
#include <Arduino.h>

#ifndef PIXELPOD_FW_VERSION
#define PIXELPOD_FW_VERSION "0.2.0"
#endif

#ifndef PIXELPOD_TFT_TAB
#define PIXELPOD_TFT_TAB 2
#endif

#if defined(PIXELPOD_BOARD_ESP32S3)
static constexpr uint8_t PIN_I2C_SDA = 8;
static constexpr uint8_t PIN_I2C_SCL = 9;
static constexpr uint8_t PIN_BTN_PREV = 4;
static constexpr uint8_t PIN_BTN_PLAY = 5;
static constexpr uint8_t PIN_BTN_NEXT = 6;
static constexpr uint8_t PIN_BTN_VOL_DOWN = 7;
static constexpr uint8_t PIN_BTN_VOL_UP = 15;
static constexpr uint8_t PIN_TFT_CS = 10;
static constexpr uint8_t PIN_TFT_DC = 14;
static constexpr uint8_t PIN_TFT_RST = 17;
static constexpr uint8_t PIN_TFT_BL = 18;
static constexpr uint8_t PIN_TFT_MOSI = 11;
static constexpr uint8_t PIN_TFT_MISO = 13;
static constexpr uint8_t PIN_TFT_SCLK = 12;
#else
static constexpr uint8_t PIN_I2C_SDA = 21;
static constexpr uint8_t PIN_I2C_SCL = 22;
static constexpr uint8_t PIN_BTN_PREV = 25;
static constexpr uint8_t PIN_BTN_PLAY = 26;
static constexpr uint8_t PIN_BTN_NEXT = 27;
static constexpr uint8_t PIN_BTN_VOL_DOWN = 32;
static constexpr uint8_t PIN_BTN_VOL_UP = 33;
static constexpr uint8_t PIN_TFT_CS = 5;
static constexpr uint8_t PIN_TFT_DC = 4;
static constexpr uint8_t PIN_TFT_RST = 16;
static constexpr uint8_t PIN_TFT_BL = 17;
static constexpr uint8_t PIN_TFT_MOSI = 23;
static constexpr uint8_t PIN_TFT_MISO = 19;
static constexpr uint8_t PIN_TFT_SCLK = 18;
#endif

static constexpr uint8_t OLED_ADDR = 0x3C;
static constexpr uint8_t OLED_WIDTH = 128;
static constexpr uint8_t OLED_HEIGHT = 64;

#if defined(PIXELPOD_DISPLAY_ST7735)
static constexpr uint8_t PIXELPOD_DISPLAY_WIDTH = 128;
static constexpr uint8_t PIXELPOD_DISPLAY_HEIGHT = 160;
static constexpr uint8_t PIXELPOD_ART_SIZE = 89;
static constexpr uint8_t PIXELPOD_ART_X = 20;
static constexpr uint8_t PIXELPOD_ART_Y = 16;
static constexpr uint8_t PIXELPOD_HEADER_H = 13;
static constexpr uint8_t PIXELPOD_TITLE_Y = 110;
static constexpr uint8_t PIXELPOD_TITLE_H = 13;
static constexpr uint8_t PIXELPOD_TITLE_TEXT_Y = 113;
static constexpr uint8_t PIXELPOD_ARTIST_Y = 128;
static constexpr uint8_t PIXELPOD_ARTIST_H = 8;
static constexpr uint8_t PIXELPOD_ARTIST_TEXT_Y = 133;
static constexpr uint8_t PIXELPOD_FOOTER_Y = 139;
static constexpr uint8_t PIXELPOD_FOOTER_H = 21;
static constexpr uint8_t PIXELPOD_FOOTER_TIME_Y = 141;
static constexpr uint8_t PIXELPOD_FOOTER_BAR_Y = 152;
static constexpr uint8_t PIXELPOD_VOLUME_Y = 141;
static constexpr uint8_t PIXELPOD_VOLUME_H = 17;
#else
static constexpr uint8_t PIXELPOD_DISPLAY_WIDTH = 64;
static constexpr uint8_t PIXELPOD_DISPLAY_HEIGHT = 128;
static constexpr uint8_t PIXELPOD_ART_SIZE = 0;
static constexpr uint8_t PIXELPOD_ART_X = 0;
static constexpr uint8_t PIXELPOD_ART_Y = 0;
#endif

static constexpr size_t PIXELPOD_ARTWORK_MAX_BYTES = 32768;
static constexpr size_t PIXELPOD_ARTWORK_URL_MAX = 512;
static constexpr unsigned long PIXELPOD_ARTWORK_RETRY_MS = 5000;
#ifndef PIXELPOD_ENABLE_ARTWORK_FETCH
#define PIXELPOD_ENABLE_ARTWORK_FETCH 1
#endif

static constexpr uint16_t HTTP_PORT = 80;
static constexpr const char* DEVICE_WS_PATH = "/ws/pixelpod";
static constexpr const char* BRIDGE_WS_PATH = "/ws/bridge/youtube-music";
static constexpr const char* STATUS_PATH = "/api/v1/status";
static constexpr const char* COMMAND_PATH = "/api/v1/commands";
static constexpr const char* NOW_PLAYING_PATH = "/api/v1/now-playing";
static constexpr const char* MDNS_NAME = "pixelpod";
static constexpr const char* AP_PREFIX = "PixelPod-Setup-";
static constexpr const char* PREF_NS = "pixelpod";
static constexpr const char* PREF_WIFI_SSID = "wifi_ssid";
static constexpr const char* PREF_WIFI_PASS = "wifi_pass";
static constexpr const char* PREF_DEVICE_ID = "device_id";
static constexpr const char* PREF_PAIRING_TOKEN = "pairing_token";
static constexpr uint8_t PAIRING_TOKEN_BYTES = 16;

static constexpr unsigned long WIFI_CONNECT_TIMEOUT_MS = 15000;
static constexpr unsigned long HEARTBEAT_MS = 15000;
static constexpr unsigned long STALE_MS = 45000;
static constexpr unsigned long COMMAND_TIMEOUT_MS = 3000;
static constexpr unsigned long UI_TICK_MS = 250;
static constexpr unsigned long RECONNECT_MS = 2000;
static constexpr uint8_t MAX_VOLUME = 100;
#ifndef PIXELPOD_DEBUG_SERIAL
#define PIXELPOD_DEBUG_SERIAL 0
#endif
