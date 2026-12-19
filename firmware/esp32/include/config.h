#pragma once
#include <Arduino.h>

#ifndef PIXELPOD_FW_VERSION
#define PIXELPOD_FW_VERSION "0.2.0"
#endif

#if defined(PIXELPOD_BOARD_ESP32S3)
static constexpr uint8_t PIN_I2C_SDA = 8;
static constexpr uint8_t PIN_I2C_SCL = 9;
static constexpr uint8_t PIN_BTN_PREV = 4;
static constexpr uint8_t PIN_BTN_PLAY = 5;
static constexpr uint8_t PIN_BTN_NEXT = 6;
static constexpr uint8_t PIN_ENC_A = 7;
static constexpr uint8_t PIN_ENC_B = 15;
static constexpr uint8_t PIN_ENC_SW = 16;
#else
static constexpr uint8_t PIN_I2C_SDA = 21;
static constexpr uint8_t PIN_I2C_SCL = 22;
static constexpr uint8_t PIN_BTN_PREV = 25;
static constexpr uint8_t PIN_BTN_PLAY = 26;
static constexpr uint8_t PIN_BTN_NEXT = 27;
static constexpr uint8_t PIN_ENC_A = 32;
static constexpr uint8_t PIN_ENC_B = 33;
static constexpr uint8_t PIN_ENC_SW = 14;
#endif

static constexpr uint8_t OLED_ADDR = 0x3C;
static constexpr uint8_t OLED_WIDTH = 128;
static constexpr uint8_t OLED_HEIGHT = 64;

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
