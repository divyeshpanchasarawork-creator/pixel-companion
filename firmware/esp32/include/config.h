#pragma once
#include <Arduino.h>

#ifndef PIXELPOD_FW_VERSION
#define PIXELPOD_FW_VERSION "0.1.0"
#endif

// Board defaults (ESP32 DevKit / common dev boards). Override per board in platformio.ini.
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

static constexpr uint16_t WS_PORT = 80; // use 80 in READY mode (no HTTP server then)
static constexpr const char* WS_PATH = "/ws/bridge/youtube-music";
static constexpr const char* MDNS_NAME = "pixelpod";
static constexpr const char* AP_PREFIX = "PixelPod-Setup-";
static constexpr const char* PREF_NS = "pixelpod";
static constexpr const char* PREF_WIFI_SSID = "wifi_ssid";
static constexpr const char* PREF_WIFI_PASS = "wifi_pass";
static constexpr const char* PREF_DEVICE_ID = "device_id";

static constexpr unsigned long WIFI_CONNECT_TIMEOUT_MS = 15000;
static constexpr unsigned long HEARTBEAT_MS = 5000;
static constexpr unsigned long UI_TICK_MS = 250;
static constexpr unsigned long RECONNECT_MS = 2000;
static constexpr uint8_t MAX_VOLUME = 100;
