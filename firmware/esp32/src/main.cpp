#include <Arduino.h>
#include <WiFi.h>
#include <DNSServer.h>
#include <ESPmDNS.h>
#include <Preferences.h>
#include <LittleFS.h>
#include <time.h>
#include <ArduinoJson.h>
#include <ESPAsyncWebServer.h>
#include <AsyncTCP.h>
#include <Wire.h>
#include <SPI.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <Adafruit_ST7735.h>
#include <Fonts/TomThumb.h>
#include <JPEGDEC.h>
#include <RotaryEncoder.h>

#include "config.h"
#include "google_ca.h"

#if defined(PIXELPOD_DISPLAY_ST7735)
#define POD_COLOR_ON ST77XX_WHITE
#define POD_COLOR_OFF ST77XX_BLACK
#define POD_COLOR_MUTED ST77XX_CYAN
#define POD_COLOR_ACCENT ST77XX_GREEN
#else
#define POD_COLOR_ON SSD1306_WHITE
#define POD_COLOR_OFF SSD1306_BLACK
#define POD_COLOR_MUTED SSD1306_WHITE
#define POD_COLOR_ACCENT SSD1306_WHITE
#endif

enum class PodMode { BOOT, SETUP, CONNECTING_WIFI, READY, WIFI_ERROR };

struct PlaybackState {
  String id;
  String title;
  String artist;
  String album;
  String artworkUrl;
  String playbackState = "PAUSED";
  int volume = 50;
  int positionSeconds = 0;
  int durationSeconds = 0;
  bool hasTrack = false;
  unsigned long stateSeq = 0;
  unsigned long stateRevision = 0;
  String lastObservedAt;
};

struct ControlledTab {
  bool present = false;
  int id = 0;
  String title;
  bool autoTab = true;
};

struct CommandRecord {
  String commandId;
  String requestId;
  String action;
  String source;
  String status;
  String errorCode;
  unsigned long issuedAt = 0;
};

struct CommandAck {
  bool present = false;
  String commandId;
  String requestId;
  String action;
  String status;
  String errorCode;
  String errorMessage;
  unsigned long at = 0;
};

static Preferences prefs;
static DNSServer dns;
static AsyncWebServer server(HTTP_PORT);
static AsyncWebSocket deviceWs(DEVICE_WS_PATH);
static AsyncWebSocket bridgeWs(BRIDGE_WS_PATH);
#if defined(PIXELPOD_DISPLAY_ST7735)
static Adafruit_ST7735 display(PIN_TFT_CS, PIN_TFT_DC, PIN_TFT_MOSI, PIN_TFT_SCLK, PIN_TFT_RST);
#else
static Adafruit_SSD1306 display(OLED_WIDTH, OLED_HEIGHT, &Wire, -1);
#endif
static RotaryEncoder encoder(PIN_ENC_A, PIN_ENC_B, RotaryEncoder::LatchMode::FOUR3);

static PodMode mode = PodMode::BOOT;
static String wifiSsid;
static String wifiPass;
static String deviceId;
static String pairingToken;
static String apName;
static PlaybackState playback;
static ControlledTab controlledTab;
static CommandRecord lastCommand;
static CommandRecord commandSlots[16];
static uint8_t commandCursor = 0;
static CommandAck lastAck;
static unsigned long restartRequestedAt = 0;
static unsigned long lastFailedHelloAt = 0;
static uint8_t failedHelloCount = 0;
static bool bridgeConnected = false;
static uint32_t bridgeClientId = 0;
static unsigned long bridgeLastSeen = 0;
static unsigned long lastBridgePing = 0;
static unsigned long bootMillis = 0;
static unsigned long deviceConnectedAt = 0;
static unsigned long deviceLastSeen = 0;
static unsigned long lastUi = 0;
static unsigned long lastWifiAttempt = 0;
static unsigned long lastEncoderPos = 0;
static unsigned long lastVolumeSend = 0;
static long pendingVolumeDelta = 0;
static bool displayOk = false;
static bool statusRefreshPending = false;
static bool servicesStarted = false;
static String lastError;
static unsigned long volumeOverlayUntil = 0;
static bool volumeOverlayShown = false;

#if defined(PIXELPOD_DISPLAY_ST7735)
static uint16_t artworkPixels[PIXELPOD_ART_SIZE * PIXELPOD_ART_SIZE];
static int artworkCropX = 0;
static int artworkCropY = 0;
static bool artworkValid = false;
static bool artworkBusy = false;
static String artworkRequestedUrl;
static String artworkLoadedUrl;
static unsigned long artworkFailedAt = 0;
static JPEGDEC jpeg;
#endif

#if defined(PIXELPOD_DISPLAY_ST7735)
static uint8_t artworkBuffer[PIXELPOD_ARTWORK_MAX_BYTES];
#endif

static void drawScreen();
static void markBridgeSeen();

static String makeHexId(const char* prefix, uint8_t bytes) {
  String out = String(prefix);
  for (uint8_t i = 0; i < bytes; i += 1) {
    uint32_t value = esp_random() & 0xFF;
    if (value < 16) out += '0';
    out += String(value, HEX);
  }
  out.toUpperCase();
  return out;
}

static String htmlEscape(const String &in) {
  String out = in;
  out.replace("&", "&amp;");
  out.replace("<", "&lt;");
  out.replace(">", "&gt;");
  out.replace("\"", "&quot;");
  return out;
}

static void loadConfig() {
  prefs.begin(PREF_NS, false);
  wifiSsid = prefs.getString(PREF_WIFI_SSID, "");
  wifiPass = prefs.getString(PREF_WIFI_PASS, "");
  deviceId = prefs.getString(PREF_DEVICE_ID, "");
  pairingToken = prefs.getString(PREF_PAIRING_TOKEN, "");
  if (deviceId.isEmpty()) {
    deviceId = makeHexId("pixelpod-", 4);
    prefs.putString(PREF_DEVICE_ID, deviceId);
  }
  if (pairingToken.length() < (PAIRING_TOKEN_BYTES * 2)) {
    pairingToken = makeHexId("", PAIRING_TOKEN_BYTES);
    prefs.putString(PREF_PAIRING_TOKEN, pairingToken);
  }
  prefs.end();
}

static void saveWifi(const String &ssid, const String &pass) {
  prefs.begin(PREF_NS, false);
  prefs.putString(PREF_WIFI_SSID, ssid);
  prefs.putString(PREF_WIFI_PASS, pass);
  prefs.end();
}

static void clearWifi() {
  prefs.begin(PREF_NS, false);
  prefs.remove(PREF_WIFI_SSID);
  prefs.remove(PREF_WIFI_PASS);
  prefs.end();
  wifiSsid = "";
  wifiPass = "";
}

static const char* modeName() {
  switch (mode) {
    case PodMode::BOOT: return "Booting";
    case PodMode::SETUP: return "Setup";
    case PodMode::CONNECTING_WIFI: return "Connecting Wi-Fi";
    case PodMode::READY: return "Ready";
    case PodMode::WIFI_ERROR: return "Wi-Fi error";
  }
  return "Unknown";
}

static time_t effectiveEpoch() {
  time_t now = time(nullptr);
  if (now < 1600000000) now = 1600000000 + (long)((millis() - bootMillis) / 1000);
  return now;
}

static String isoNowOffset(long offsetSeconds) {
  time_t now = effectiveEpoch() + offsetSeconds;
  struct tm timeinfo;
  gmtime_r(&now, &timeinfo);
  char buffer[32];
  strftime(buffer, sizeof(buffer), "%Y-%m-%dT%H:%M:%SZ", &timeinfo);
  return String(buffer);
}

static String isoNow() {
  return isoNowOffset(0);
}

static int clampVolume(int value) {
  if (value < 0) return 0;
  if (value > MAX_VOLUME) return MAX_VOLUME;
  return value;
}

static bool constantTimeEquals(const String &a, const String &b) {
  if (a.length() != b.length()) return false;
  uint8_t diff = 0;
  for (size_t i = 0; i < a.length(); i += 1) diff |= (uint8_t)(a.charAt(i) ^ b.charAt(i));
  return diff == 0;
}

static bool validAction(const String &action) {
  return action == "PLAY" || action == "PAUSE" || action == "TOGGLE_PLAY" ||
         action == "NEXT" || action == "PREVIOUS" ||
         action == "VOLUME_UP" || action == "VOLUME_DOWN";
}

static bool isLocalHost(const String &host) {
  String lower = host;
  lower.toLowerCase();
  return lower == "localhost" || lower == "127.0.0.1" || lower == "pixelpod.local" ||
         lower.startsWith("192.168.") || lower.startsWith("10.") || lower.startsWith("172.");
}

static bool isAllowedBridgeOrigin(const String &origin) {
  if (origin.isEmpty() || origin == "null") return true;
  String lower = origin;
  lower.toLowerCase();
  if (lower.startsWith("chrome-extension://") || lower.startsWith("moz-extension://")) {
    String id = lower.substring(lower.indexOf("//") + 2);
    return id.length() > 0 && id.indexOf('/') < 0;
  }
  String host;
  const char* schemes[] = { "http://", "https://", "ws://", "wss://" };
  for (uint8_t i = 0; i < 4; i += 1) {
    if (lower.startsWith(schemes[i])) {
      host = lower.substring(String(schemes[i]).length());
      break;
    }
  }
  if (host.isEmpty()) return false;
  int slash = host.indexOf('/');
  if (slash >= 0) host = host.substring(0, slash);
  int colon = host.indexOf(':');
  if (colon > 0) host = host.substring(0, colon);
  return host == "localhost" || host == "127.0.0.1" || host == "pixelpod.local" ||
         host.startsWith("192.168.") || host.startsWith("10.") || host.startsWith("172.");
}

static String requestOrigin(AsyncWebServerRequest *request) {
  if (!request) return "";
  const String &origin = request->header("Origin");
  return origin;
}

static bool isSameOriginRequest(AsyncWebServerRequest *request, bool requireOrigin = false) {
  String origin = requestOrigin(request);
  if (origin.isEmpty() || origin == "null") return !requireOrigin;
  origin.toLowerCase();
  String host = request->host();
  host.toLowerCase();
  return origin == "http://" + host || origin == "https://" + host ||
         origin == "ws://" + host || origin == "wss://" + host;
}

static void serializeWs(AsyncWebSocket &ws, JsonDocument &doc) {
  String out;
  serializeJson(doc, out);
  ws.textAll(out);
}

static void serializeClient(AsyncWebSocketClient *client, JsonDocument &doc) {
  if (!client) return;
  String out;
  serializeJson(doc, out);
  client->text(out);
}

static void sendDeviceError(AsyncWebSocketClient *client, const String &code, const String &message, const String &requestId) {
  JsonDocument doc;
  doc["protocolVersion"] = 1;
  doc["type"] = "ERROR";
  doc["deviceId"] = deviceId;
  doc["requestId"] = requestId.isEmpty() ? makeHexId("req-", 6) : requestId;
  doc["timestamp"] = isoNow();
  JsonObject payload = doc.createNestedObject("payload");
  payload["code"] = code;
  payload["message"] = message;
  payload["details"] = nullptr;
  serializeClient(client, doc);
}

static void sendRegisterAck(AsyncWebSocketClient *client, const String &targetDeviceId, const String &requestId, const String &detail) {
  JsonDocument doc;
  doc["protocolVersion"] = 1;
  doc["type"] = "REGISTER_ACK";
  doc["deviceId"] = targetDeviceId;
  doc["requestId"] = requestId;
  doc["timestamp"] = isoNow();
  JsonObject payload = doc.createNestedObject("payload");
  payload["accepted"] = true;
  payload["detail"] = detail;
  serializeClient(client, doc);
}

static void sendHeartbeatAck(AsyncWebSocketClient *client, const String &targetDeviceId, const String &requestId) {
  JsonDocument doc;
  doc["protocolVersion"] = 1;
  doc["type"] = "HEARTBEAT_ACK";
  doc["deviceId"] = targetDeviceId;
  doc["requestId"] = requestId;
  doc["timestamp"] = isoNow();
  doc.createNestedObject("payload");
  serializeClient(client, doc);
}

static void fillPlaybackJson(JsonObject target) {
  if (playback.hasTrack) {
    JsonObject song = target.createNestedObject("song");
    song["id"] = playback.id;
    song["title"] = playback.title;
    song["artist"] = playback.artist;
    song["album"] = playback.album;
    song["durationSeconds"] = playback.durationSeconds;
    song["artworkUrl"] = playback.artworkUrl;
    song["positionSeconds"] = playback.positionSeconds;
  } else {
    target["song"] = nullptr;
  }
  target["playbackState"] = playback.playbackState;
  target["volume"] = playback.volume;
  target["positionSeconds"] = playback.positionSeconds;
  target["updatedAt"] = playback.lastObservedAt.isEmpty() ? isoNow() : playback.lastObservedAt;
  target["stateRevision"] = playback.stateRevision;
  target["stateSeq"] = playback.stateSeq;
}

static void publishCurrentState(AsyncWebSocketClient *client = nullptr) {
  JsonDocument doc;
  doc["protocolVersion"] = 1;
  doc["type"] = "STATE_UPDATE";
  doc["deviceId"] = deviceId;
  doc["requestId"] = makeHexId("req-", 6);
  doc["timestamp"] = isoNow();
  JsonObject payload = doc.createNestedObject("payload");
  fillPlaybackJson(payload);
  if (client) serializeClient(client, doc);
  else serializeWs(deviceWs, doc);
}

static void sendDeviceState(AsyncWebSocketClient *client, const String &state) {
  JsonDocument doc;
  doc["protocolVersion"] = 1;
  doc["type"] = "DEVICE_STATE";
  doc["deviceId"] = deviceId;
  doc["requestId"] = makeHexId("req-", 6);
  doc["timestamp"] = isoNow();
  JsonObject payload = doc.createNestedObject("payload");
  payload["state"] = state;
  payload["clientType"] = "ESP32";
  payload["connectedAt"] = deviceConnectedAt ? isoNowOffset((long)((deviceConnectedAt - bootMillis) / 1000) - (long)((millis() - bootMillis) / 1000)) : isoNow();
  payload["lastSeenAt"] = isoNow();
  serializeClient(client, doc);
}

static void broadcastDeviceState(const String &state) {
  for (AsyncWebSocketClient &entry : deviceWs.getClients()) {
    AsyncWebSocketClient *client = &entry;
    sendDeviceState(client, state);
  }
}

static void broadcastCommandAck(const CommandRecord &record) {
  if (record.commandId.isEmpty()) return;
  JsonDocument doc;
  doc["protocolVersion"] = 1;
  doc["type"] = "COMMAND_ACK";
  doc["deviceId"] = deviceId;
  doc["requestId"] = record.requestId.isEmpty() ? record.commandId : record.requestId;
  doc["timestamp"] = isoNow();
  JsonObject payload = doc.createNestedObject("payload");
  payload["commandId"] = record.commandId;
  payload["action"] = record.action;
  payload["status"] = record.status;
  payload["ok"] = record.status != "FAILED" && record.status != "REJECTED" && record.status != "TIMEOUT";
  payload["source"] = record.source;
  payload["errorCode"] = record.errorCode;
  payload["error"] = record.errorCode;
  payload["at"] = isoNow();
  serializeWs(deviceWs, doc);
}

static CommandRecord* findCommand(const String &commandId) {
  if (commandId.isEmpty()) return nullptr;
  for (uint8_t i = 0; i < 16; i += 1) {
    if (commandSlots[i].commandId == commandId) return &commandSlots[i];
  }
  return nullptr;
}

static String buildStatusJson() {
  JsonDocument doc;
  doc["protocolVersion"] = 1;
  doc["serverTime"] = isoNow();
  doc["provider"] = "esp32-bridge";
  doc["bridgeConnected"] = bridgeConnected;
  doc["deviceId"] = deviceId;
  doc["connectedDevices"] = deviceWs.count();

  JsonObject runtime = doc.createNestedObject("runtime");
  runtime["mode"] = "esp32-product";
  runtime["runtimeId"] = deviceId;
  runtime["fwVersion"] = PIXELPOD_FW_VERSION;
  runtime["pairingRequired"] = true;

  JsonObject bridge = doc.createNestedObject("bridge");
  bridge["connected"] = bridgeConnected;
  bridge["provider"] = "youtube-music";
  if (bridgeLastSeen) bridge["lastSeenAt"] = isoNowOffset((long)((bridgeLastSeen - bootMillis) / 1000) - (long)((millis() - bootMillis) / 1000));
  else bridge["lastSeenAt"] = nullptr;
  if (controlledTab.present) {
    JsonObject tab = bridge.createNestedObject("controlledTab");
    tab["id"] = controlledTab.id;
    tab["title"] = controlledTab.title;
    tab["auto"] = controlledTab.autoTab;
  } else {
    bridge["controlledTab"] = nullptr;
  }

  JsonObject device = doc.createNestedObject("device");
  device["state"] = bridgeConnected ? "CONNECTED" : "DISCONNECTED";
  device["clientType"] = "ESP32";
  device["connectedAt"] = deviceConnectedAt ? isoNowOffset((long)((deviceConnectedAt - bootMillis) / 1000) - (long)((millis() - bootMillis) / 1000)) : isoNow();
  device["lastSeenAt"] = isoNow();

  JsonObject playbackOut = doc.createNestedObject("playback");
  fillPlaybackJson(playbackOut);

  JsonArray devices = doc.createNestedArray("devices");
  for (AsyncWebSocketClient &entry : deviceWs.getClients()) {
    AsyncWebSocketClient *client = &entry;
    JsonObject entry = devices.createNestedObject();
    entry["id"] = String(client->id());
    entry["state"] = "CONNECTED";
  }

  if (controlledTab.present) {
    JsonObject tab = doc.createNestedObject("controlledTab");
    tab["id"] = controlledTab.id;
    tab["title"] = controlledTab.title;
    tab["auto"] = controlledTab.autoTab;
  } else {
    doc["controlledTab"] = nullptr;
  }

  if (lastAck.present) {
    JsonObject ack = doc.createNestedObject("lastCommandAck");
    ack["commandId"] = lastAck.commandId;
    ack["requestId"] = lastAck.requestId;
    ack["action"] = lastAck.action;
    ack["status"] = lastAck.status;
    ack["errorCode"] = lastAck.errorCode;
    ack["error"] = lastAck.errorMessage;
    ack["ok"] = lastAck.status == "EXECUTED";
    ack["at"] = isoNowOffset((long)((lastAck.at - bootMillis) / 1000) - (long)((millis() - bootMillis) / 1000));
  } else {
    doc["lastCommandAck"] = nullptr;
  }

  JsonObject command = doc.createNestedObject("command");
  if (lastCommand.commandId.isEmpty()) {
    command["last"] = nullptr;
  } else {
    JsonObject last = command.createNestedObject("last");
    last["commandId"] = lastCommand.commandId;
    last["action"] = lastCommand.action;
    last["source"] = lastCommand.source;
    last["status"] = lastCommand.status;
    last["errorCode"] = lastCommand.errorCode;
    last["requestedAt"] = isoNowOffset((long)((lastCommand.issuedAt - bootMillis) / 1000) - (long)((millis() - bootMillis) / 1000));
    if (lastAck.present) last["ackedAt"] = isoNowOffset((long)((lastAck.at - bootMillis) / 1000) - (long)((millis() - bootMillis) / 1000));
    else last["ackedAt"] = nullptr;
  }

  String out;
  serializeJson(doc, out);
  return out;
}

static void sendJson(AsyncWebServerRequest *request, int code, const String &json) {
  request->send(code, "application/json", json);
}

static void forwardCommand(const String &action, const String &source, const String &requestId, const String &preferredCommandId = "") {
  CommandRecord &record = commandSlots[commandCursor];
  commandCursor = (commandCursor + 1) % 16;
  record.commandId = preferredCommandId.isEmpty() ? makeHexId("cmd-", 8) : preferredCommandId;
  record.requestId = requestId.isEmpty() ? record.commandId : requestId;
  record.action = action;
  record.source = source;
  record.issuedAt = millis();
  record.status = "QUEUED";
  record.errorCode = "OK";
  lastCommand = record;

  if (!validAction(action)) {
    record.status = "REJECTED";
    record.errorCode = "INVALID_PAYLOAD";
    lastCommand = record;
    broadcastCommandAck(record);
    return;
  }
  if (!bridgeConnected || bridgeClientId == 0) {
    record.status = "REJECTED";
    record.errorCode = "NO_BRIDGE";
    lastCommand = record;
    broadcastCommandAck(record);
    return;
  }

  record.status = "FORWARDED";
  record.errorCode = "OK";
  lastCommand = record;

  JsonDocument doc;
  doc["protocolVersion"] = 1;
  doc["type"] = "BRIDGE_COMMAND";
  doc["commandId"] = record.commandId;
  doc["requestId"] = record.commandId;
  doc["action"] = action;
  doc["issuedAt"] = isoNow();
  doc["source"] = source;
  doc["expiresAt"] = isoNowOffset(3);
  serializeWs(bridgeWs, doc);
  broadcastCommandAck(record);
}

static void sendBridgeWelcome(AsyncWebSocketClient *client, bool accepted, const char* errorCode) {
  JsonDocument doc;
  doc["protocolVersion"] = 1;
  doc["type"] = "BRIDGE_WELCOME";
  doc["runtimeId"] = deviceId;
  doc["fwVersion"] = PIXELPOD_FW_VERSION;
  doc["accepted"] = accepted;
  doc["authRequired"] = true;
  doc["errorCode"] = errorCode;
  serializeClient(client, doc);
}

static void sendBridgeError(AsyncWebSocketClient *client, const String &code, const String &message, const String &commandId) {
  JsonDocument doc;
  doc["protocolVersion"] = 1;
  doc["type"] = "BRIDGE_ERROR";
  doc["code"] = code;
  doc["message"] = message;
  if (commandId.isEmpty()) doc["commandId"] = nullptr;
  else doc["commandId"] = commandId;
  serializeClient(client, doc);
}

static void sendBridgePong(AsyncWebSocketClient *client, unsigned long long ts) {
  JsonDocument doc;
  doc["protocolVersion"] = 1;
  doc["type"] = "BRIDGE_PONG";
  doc["ts"] = ts;
  serializeClient(client, doc);
}

static void sendBridgePing() {
  JsonDocument doc;
  doc["protocolVersion"] = 1;
  doc["type"] = "BRIDGE_PING";
  doc["ts"] = (unsigned long long)millis();
  serializeWs(bridgeWs, doc);
}

static void applyBridgeState(JsonObject player, unsigned long seq, const String &observedAt) {
  if (seq <= playback.stateSeq) return;
  playback.stateSeq = seq;
  playback.stateRevision += 1;

  playback.id = player["id"] | "";
  if (playback.id.isEmpty()) playback.id = player["mediaKey"] | "";
  playback.title = player["title"] | "Unknown title";
  playback.artist = player["artist"] | "Unknown artist";
  playback.album = player["album"] | "YouTube Music";
  playback.artworkUrl = player["artworkUrl"] | "";
  playback.playbackState = player["playbackState"] | "PAUSED";
  int volume = playback.volume;
  if (!player["volume0_100"].isNull()) volume = player["volume0_100"] | volume;
  else if (!player["volume"].isNull()) volume = player["volume"] | volume;
  playback.volume = clampVolume(volume);
  playback.positionSeconds = player["positionSeconds"] | 0;
  playback.durationSeconds = player["durationSeconds"] | 0;
  playback.lastObservedAt = observedAt.isEmpty() ? isoNow() : observedAt;
  playback.hasTrack = true;
  drawScreen();
}

static void handleBridgeHello(AsyncWebSocketClient *client, JsonDocument &doc) {
  String token = doc["auth"]["pairingToken"] | "";
  if (failedHelloCount >= 5 && millis() - lastFailedHelloAt < 10000) {
    sendBridgeError(client, "AUTH_INVALID", "Too many failed pairing attempts", "");
    return;
  }
  if (token.isEmpty()) {
    failedHelloCount += 1;
    lastFailedHelloAt = millis();
    sendBridgeWelcome(client, false, "AUTH_REQUIRED");
    sendBridgeError(client, "AUTH_REQUIRED", "Pairing token required", "");
    return;
  }
  if (!constantTimeEquals(token, pairingToken)) {
    failedHelloCount += 1;
    lastFailedHelloAt = millis();
    sendBridgeWelcome(client, false, "AUTH_INVALID");
    sendBridgeError(client, "AUTH_INVALID", "Pairing token does not match", "");
    return;
  }

  failedHelloCount = 0;
  bridgeConnected = true;
  bridgeClientId = client->id();
  bridgeLastSeen = millis();
  lastBridgePing = millis();
  playback.stateSeq = 0;
  playback.hasTrack = false;
  sendBridgeWelcome(client, true, nullptr);
  broadcastDeviceState("CONNECTED");
  publishCurrentState();
  drawScreen();
}

static void handleBridgeState(AsyncWebSocketClient *client, JsonDocument &doc) {
  if (!bridgeConnected || client->id() != bridgeClientId) return;
  bridgeLastSeen = millis();

  JsonObject tab = doc["controlledTab"].as<JsonObject>();
  if (!tab.isNull()) {
    controlledTab.present = true;
    controlledTab.id = tab["id"] | 0;
    controlledTab.title = tab["title"] | "YouTube Music";
    controlledTab.autoTab = tab["auto"] | true;
  } else if (doc.containsKey("controlledTab")) {
    controlledTab.present = false;
    controlledTab.id = 0;
    controlledTab.title = "";
    controlledTab.autoTab = true;
  }

  String reason = doc["reason"] | "";
  if (reason == "no-tab" || reason == "no-player" || reason == "tab-closed" || reason == "stale" || reason == "no-state" || reason == "no-state-after-command") {
    playback.hasTrack = false;
    publishCurrentState();
    return;
  }

  JsonObject player = doc["player"].as<JsonObject>();
  if (player.isNull()) player = doc["payload"].as<JsonObject>();
  if (player.isNull()) {
    publishCurrentState();
    return;
  }

  unsigned long seq = doc["stateSeq"] | 0UL;
  if (seq == 0) seq = playback.stateSeq + 1;
  String observedAt = doc["observedAt"] | "";
  applyBridgeState(player, seq, observedAt);
  publishCurrentState();
}

static void handleBridgeAck(AsyncWebSocketClient *client, JsonDocument &doc) {
  if (!bridgeConnected || client->id() != bridgeClientId) return;
  bridgeLastSeen = millis();

  String status = doc["status"] | "";
  if (status.isEmpty()) status = (doc["ok"] | false) ? "EXECUTED" : "FAILED";
  lastAck.present = true;
  lastAck.commandId = doc["commandId"] | "";
  if (lastAck.commandId.isEmpty()) lastAck.commandId = doc["requestId"] | "";
  lastAck.requestId = doc["requestId"] | lastAck.commandId;
  lastAck.action = doc["action"] | "";
  lastAck.status = status;
  lastAck.errorCode = doc["errorCode"] | (status == "EXECUTED" ? "OK" : "COMMAND_FAILED");
  lastAck.errorMessage = doc["errorMessage"] | "";
  if (lastAck.errorMessage.isEmpty()) lastAck.errorMessage = doc["error"] | "";
  lastAck.at = millis();

  CommandRecord *record = findCommand(lastAck.commandId);
  if (record) {
    record->status = status;
    record->errorCode = lastAck.errorCode;
    lastCommand = *record;
    broadcastCommandAck(*record);
  }
}

static void handleBridgeData(AsyncWebSocketClient *client, const String &text) {
  JsonDocument doc;
  DeserializationError err = deserializeJson(doc, text);
  if (err) return;
  const char* type = doc["type"] | "";
  if (strcmp(type, "BRIDGE_HELLO") == 0) {
    handleBridgeHello(client, doc);
    return;
  }
  if (!bridgeConnected || client->id() != bridgeClientId) return;
  markBridgeSeen();
  if (strcmp(type, "BRIDGE_STATE") == 0) handleBridgeState(client, doc);
  else if (strcmp(type, "BRIDGE_ACK") == 0) handleBridgeAck(client, doc);
  else if (strcmp(type, "BRIDGE_PING") == 0) sendBridgePong(client, doc["ts"] | (unsigned long long)millis());
  else if (strcmp(type, "BRIDGE_PONG") == 0) bridgeLastSeen = millis();
}

static void markBridgeSeen() {
  bridgeLastSeen = millis();
}

static void handleDeviceData(AsyncWebSocketClient *client, const String &text) {
  JsonDocument doc;
  DeserializationError err = deserializeJson(doc, text);
  if (err) {
    sendDeviceError(client, "MALFORMED_MESSAGE", "Message is not valid JSON", "");
    return;
  }
  if ((doc["protocolVersion"] | 0) != 1) {
    sendDeviceError(client, "UNSUPPORTED_PROTOCOL", "Unsupported protocol version", doc["requestId"] | "");
    return;
  }
  String type = doc["type"] | "";
  String targetDeviceId = doc["deviceId"] | "";
  String requestId = doc["requestId"] | "";
  if (targetDeviceId.isEmpty()) {
    sendDeviceError(client, "INVALID_DEVICE_ID", "deviceId is required", requestId);
    return;
  }
  if (!doc.containsKey("payload") || doc["payload"].isNull()) {
    sendDeviceError(client, "MISSING_PAYLOAD", "payload is required", requestId);
    return;
  }

  deviceLastSeen = millis();
  if (type == "REGISTER") {
    if (deviceConnectedAt == 0) deviceConnectedAt = millis();
    sendRegisterAck(client, targetDeviceId, requestId, "registered");
    sendDeviceState(client, "CONNECTED");
    publishCurrentState(client);
  } else if (type == "HEARTBEAT") {
    sendHeartbeatAck(client, targetDeviceId, requestId);
  } else if (type == "RESYNC") {
    sendDeviceState(client, "CONNECTED");
    publishCurrentState(client);
  } else if (type == "COMMAND") {
    String action = doc["payload"]["action"] | "";
    String commandId = doc["payload"]["commandId"] | "";
    forwardCommand(action, "device", commandId.isEmpty() ? requestId : commandId);
  } else if (type == "UNREGISTER") {
    sendRegisterAck(client, targetDeviceId, requestId, "unregistered");
  } else {
    sendDeviceError(client, "UNSUPPORTED_MESSAGE_TYPE", "Unsupported message type", requestId);
  }
}

#if defined(PIXELPOD_DISPLAY_ST7735)
static uint8_t tftInitTab() {
  switch (PIXELPOD_TFT_TAB) {
    case 0: return INITR_GREENTAB;
    case 1: return INITR_REDTAB;
    default: return INITR_BLACKTAB;
  }
}
#endif

static bool initDisplay() {
#if defined(PIXELPOD_DISPLAY_ST7735)
  pinMode(PIN_TFT_BL, OUTPUT);
  digitalWrite(PIN_TFT_BL, HIGH);
  SPI.begin(PIN_TFT_SCLK, PIN_TFT_MISO, PIN_TFT_MOSI, PIN_TFT_CS);
  display.initR(tftInitTab());
  display.setRotation(0);
  display.fillScreen(POD_COLOR_OFF);
  return true;
#else
  display.setRotation(1);
  bool ok = display.begin(SSD1306_SWITCHCAPVCC, OLED_ADDR);
  if (ok) {
    display.clearDisplay();
    display.display();
  }
  return ok;
#endif
}

static int displayTextWidth(const String &text) {
  int16_t x1 = 0;
  int16_t y1 = 0;
  uint16_t w = 0;
  uint16_t h = 0;
  display.getTextBounds(text, 0, 0, &x1, &y1, &w, &h);
  return (int)w;
}

static String formatTimeLocal(int seconds) {
  if (seconds < 0) seconds = 0;
  char buffer[16];
  snprintf(buffer, sizeof(buffer), "%d:%02d", seconds / 60, seconds % 60);
  return String(buffer);
}

static String displayClipped(const String &text, int maxChars) {
  if (maxChars <= 0) return "";
  if (text.length() <= (size_t)maxChars) return text;
  String out = text.substring(0, maxChars - 1);
  out += '.';
  return out;
}

static void drawRightText(const String &text, int rightX, int y) {
  display.setCursor(rightX - displayTextWidth(text), y);
  display.print(text);
}

static void drawStatusIcons(int rightX, int y, bool wifiOn, bool wifiConnecting, bool bridgeOn, bool bridgeConnecting, bool studioOn, bool studioConnecting) {
  const int iconWidth = 5;
  const int gap = 2;
  int x = rightX - (iconWidth * 3 + gap * 2);
  uint16_t active = POD_COLOR_ACCENT;
  uint16_t inactive = POD_COLOR_MUTED;
  bool blinkOn = ((millis() / 500) % 2) == 0;

  uint16_t wifiColor = wifiOn ? active : ((wifiConnecting && blinkOn) ? active : inactive);
  if (wifiOn) {
    display.fillRect(x + 1, y + 4, 3, 1, wifiColor);
    display.fillRect(x + 2, y + 5, 1, 2, wifiColor);
    display.fillRect(x, y + 2, 5, 1, wifiColor);
  } else if (wifiConnecting) {
    display.drawRect(x, y + 2, 5, 4, wifiColor);
    if (blinkOn) display.fillRect(x + 2, y + 4, 1, 1, wifiColor);
  } else {
    display.drawRect(x, y + 2, 5, 4, inactive);
  }

  x += iconWidth + gap;
  uint16_t bridgeColor = bridgeOn ? active : ((bridgeConnecting && blinkOn) ? active : inactive);
  if (bridgeOn) {
    display.fillRect(x, y + 2, 2, 3, active);
    display.fillRect(x + 3, y + 2, 2, 3, active);
    display.fillRect(x + 2, y + 3, 1, 1, active);
  } else {
    display.drawRect(x, y + 2, 2, 3, bridgeColor);
    display.drawRect(x + 3, y + 2, 2, 3, bridgeColor);
    if (bridgeConnecting && blinkOn) display.fillRect(x + 2, y + 3, 1, 1, bridgeColor);
  }

  x += iconWidth + gap;
  uint16_t studioColor = studioOn ? active : ((studioConnecting && blinkOn) ? active : inactive);
  display.drawRect(x, y + 1, 5, 4, studioColor);
  if (studioOn) display.fillRect(x + 1, y + 2, 3, 2, active);
  if (studioConnecting && blinkOn) display.fillRect(x + 1, y + 2, 3, 2, studioColor);
  display.fillRect(x + 2, y + 6, 1, 1, studioColor);
}

static void drawScrollingText(const String &text, int x, int y, int width) {
  if (text.isEmpty() || width <= 0) return;
  int textWidth = displayTextWidth(text);
  if (textWidth <= width) {
    display.setCursor(x, y);
    display.print(text);
    return;
  }
  int gap = 18;
  int cycle = textWidth + gap;
  int offset = (int)((millis() / 70UL) % (unsigned long)cycle);
  display.setCursor(x - offset, y);
  display.print(text);
  display.setCursor(x - offset + textWidth + gap, y);
  display.print(text);
}

static void drawBar(int x, int y, int width, int height, int percent) {
  if (width < 2 || height < 2) return;
  display.drawRect(x, y, width, height, POD_COLOR_ON);
  int fill = (width - 2) * percent / 100;
  if (fill > 0) display.fillRect(x + 1, y + 1, fill, height - 2, POD_COLOR_ON);
}

static void drawEqualizer(int x, int y) {
  int heights[3] = { 2, 2, 2 };
  uint16_t color = POD_COLOR_MUTED;
  if (playback.playbackState == "PLAYING") {
    unsigned long phase = millis() / 260;
    heights[0] = 2 + (phase % 4);
    heights[1] = 2 + ((phase / 2) % 5);
    heights[2] = 2 + ((phase / 3) % 4);
    color = POD_COLOR_ACCENT;
  }
  for (uint8_t i = 0; i < 3; i += 1) {
    display.fillRect(x + i * 3, y + 7 - heights[i], 2, heights[i], color);
  }
}

static void drawVolumeOverlay() {
#if defined(PIXELPOD_DISPLAY_ST7735)
  const int x = 8;
  const int y = 142;
  const int w = 112;
  const int h = 14;
  display.fillRect(x, y, w, h, POD_COLOR_OFF);
  display.drawRect(x, y, w, h, POD_COLOR_ON);
  display.setFont(&TomThumb);
  display.setCursor(x + 4, y + 10);
  display.print("VOL");
  String value = String(playback.volume) + "%";
  drawRightText(value, x + w - 4, y + 10);
  display.setFont(NULL);
  drawBar(x + 24, y + 5, w - 50, 4, playback.volume);
#else
  const int x = 1;
  const int y = 112;
  const int w = 62;
  const int h = 14;
  display.fillRect(x, y, w, h, POD_COLOR_OFF);
  display.drawRect(x, y, w, h, POD_COLOR_ON);
  display.setFont(&TomThumb);
  display.setCursor(x + 3, y + 10);
  display.print("VOL");
  String value = String(playback.volume) + "%";
  drawRightText(value, x + w - 3, y + 10);
  display.setFont(NULL);
  drawBar(x + 20, y + 5, w - 38, 3, playback.volume);
#endif
}

static int drawPairingToken(int x, int y, int maxChars, int lineHeight) {
  int limit = pairingToken.length();
  for (int line = 0; line < 4; line += 1) {
    int start = line * maxChars;
    if (start >= limit) break;
    int end = start + maxChars;
    if (end > limit) end = limit;
    display.setCursor(x, y + line * lineHeight);
    display.print(pairingToken.substring(start, end));
  }
  return y + 4 * lineHeight;
}

static void drawStatusBlock(int x, int y, int maxChars, int lineHeight) {
  int yy = y;
  if (mode == PodMode::SETUP) {
    display.setCursor(x, yy);
    display.print(displayClipped(String("Wi-Fi: ") + apName, maxChars));
    yy += lineHeight;
    yy = drawPairingToken(x, yy, maxChars, lineHeight);
  } else if (mode == PodMode::CONNECTING_WIFI) {
    display.setCursor(x, yy);
    display.print(displayClipped(wifiSsid, maxChars));
    yy += lineHeight;
    display.setCursor(x, yy);
    display.print(displayClipped("Connecting...", maxChars));
  } else if (mode == PodMode::WIFI_ERROR) {
    display.setCursor(x, yy);
    display.print(displayClipped("Could not connect", maxChars));
    yy += lineHeight;
    display.setCursor(x, yy);
    display.print(displayClipped("Hold setup / reboot", maxChars));
    yy += lineHeight;
    display.setCursor(x, yy);
    display.print(displayClipped(lastError.isEmpty() ? "Retrying Wi-Fi" : lastError, maxChars));
  } else {
    display.setCursor(x, yy);
    display.print(displayClipped("Pairing code", maxChars));
    yy += lineHeight;
    yy = drawPairingToken(x, yy, maxChars, lineHeight);
    display.setCursor(x, yy);
    display.print(displayClipped(bridgeConnected ? "Bridge connected" : "Waiting for bridge", maxChars));
  }
}

static bool isAllowedArtworkHost(const String &url) {
  if (!url.startsWith("https://")) return false;
  int start = url.indexOf("://") + 3;
  int slash = url.indexOf('/', start);
  String host = slash >= 0 ? url.substring(start, slash) : url.substring(start);
  int colon = host.indexOf(':');
  if (colon > 0) host = host.substring(0, colon);
  host.toLowerCase();
  static const char* allowed[] = {
    "i.ytimg.com", "img.youtube.com", "ytimg.googleusercontent.com",
    "lh3.googleusercontent.com", "lh4.googleusercontent.com",
    "lh5.googleusercontent.com", "lh6.googleusercontent.com",
    "encrypted-tbn0.gstatic.com"
  };
  for (uint8_t i = 0; i < sizeof(allowed) / sizeof(allowed[0]); i += 1) {
    String suffix = String(".") + allowed[i];
    if (host == allowed[i] || host.endsWith(suffix)) return true;
  }
  return false;
}

#if defined(PIXELPOD_DISPLAY_ST7735)
static int jpegDrawCallback(JPEGDRAW *draw) {
  if (!draw || !draw->pPixels) return 1;
  int stride = draw->iWidthUsed;
  if (stride <= 0 || draw->iHeight <= 0) return 1;
  int sx0 = draw->x > artworkCropX ? draw->x : artworkCropX;
  int sy0 = draw->y > artworkCropY ? draw->y : artworkCropY;
  int sx1 = draw->x + stride;
  int sy1 = draw->y + draw->iHeight;
  int cropEndX = artworkCropX + PIXELPOD_ART_SIZE;
  int cropEndY = artworkCropY + PIXELPOD_ART_SIZE;
  if (sx1 > cropEndX) sx1 = cropEndX;
  if (sy1 > cropEndY) sy1 = cropEndY;
  int copyWidth = sx1 - sx0;
  if (copyWidth <= 0 || sy1 <= sy0) return 1;
  for (int sy = sy0; sy < sy1; sy += 1) {
    uint16_t *src = draw->pPixels + (sy - draw->y) * stride + (sx0 - draw->x);
    uint16_t *dst = artworkPixels + (sy - artworkCropY) * PIXELPOD_ART_SIZE + (sx0 - artworkCropX);
    memcpy(dst, src, copyWidth * sizeof(uint16_t));
  }
  return 1;
}

static void refreshArtwork() {
  String url = playback.artworkUrl;
  if (!bridgeConnected || !playback.hasTrack || url.isEmpty() || WiFi.status() != WL_CONNECTED) {
    if (url != artworkRequestedUrl) {
      artworkRequestedUrl = url;
      artworkValid = false;
      artworkLoadedUrl = "";
      artworkFailedAt = 0;
    }
    return;
  }
  if (url != artworkRequestedUrl) {
    artworkRequestedUrl = url;
    artworkValid = false;
    artworkLoadedUrl = "";
    artworkFailedAt = 0;
  }
  if (artworkValid && url == artworkLoadedUrl) return;
  if (artworkBusy) return;
  if (artworkFailedAt && millis() - artworkFailedAt < PIXELPOD_ARTWORK_RETRY_MS) return;
  if (url.length() > PIXELPOD_ARTWORK_URL_MAX || !isAllowedArtworkHost(url)) {
    artworkFailedAt = millis();
    return;
  }

  artworkBusy = true;
  bool opened = false;
  bool ok = false;
  WiFiClientSecure client;
  client.setCACert(PIXELPOD_GOOGLE_ROOTS);
  client.setHandshakeTimeout(5000);
  client.setTimeout(5);
  HTTPClient http;
  http.setConnectTimeout(3000);
  http.setTimeout(5000);
  http.setFollowRedirects(HTTPC_STRICT_FOLLOW_REDIRECTS);
  http.setUserAgent("PixelPod/0.2.0");

  if (http.begin(client, url)) {
    int code = http.GET();
    int size = http.getSize();
    if (code == HTTP_CODE_OK && (size < 0 || (size_t)size <= PIXELPOD_ARTWORK_MAX_BYTES)) {
      WiFiClient *stream = http.getStreamPtr();
      size_t total = 0;
      while (http.connected() && total < PIXELPOD_ARTWORK_MAX_BYTES) {
        size_t available = stream->available();
        if (available == 0) {
          delay(1);
          continue;
        }
        size_t want = available;
        if (want > PIXELPOD_ARTWORK_MAX_BYTES - total) want = PIXELPOD_ARTWORK_MAX_BYTES - total;
        int got = stream->readBytes(artworkBuffer + total, want);
        if (got <= 0) break;
        total += (size_t)got;
      }
      if (total > 4 && artworkBuffer[0] == 0xFF && artworkBuffer[1] == 0xD8) {
        memset(artworkPixels, 0, sizeof(artworkPixels));
        if (jpeg.openRAM(artworkBuffer, (int)total, jpegDrawCallback)) {
          opened = true;
          int imageWidth = jpeg.getWidth();
          int imageHeight = jpeg.getHeight();
          if (imageWidth > 0 && imageHeight > 0) {
            int cropSize = PIXELPOD_ART_SIZE;
            if (imageWidth < cropSize) cropSize = imageWidth;
            if (imageHeight < cropSize) cropSize = imageHeight;
            artworkCropX = imageWidth > cropSize ? ((imageWidth - cropSize) / 2) & ~7 : 0;
            artworkCropY = imageHeight > cropSize ? ((imageHeight - cropSize) / 2) & ~7 : 0;
            if (artworkCropX + cropSize > imageWidth) artworkCropX = imageWidth - cropSize;
            if (artworkCropY + cropSize > imageHeight) artworkCropY = imageHeight - cropSize;
            jpeg.setPixelType(RGB565_LITTLE_ENDIAN);
            ok = jpeg.decode(0, 0, 0) == 1;
          }
        }
      }
    }
  }

  if (opened) jpeg.close();
  http.end();
  artworkBusy = false;
  if (ok) {
    artworkValid = true;
    artworkLoadedUrl = url;
    artworkFailedAt = 0;
  } else {
    artworkValid = false;
    artworkFailedAt = millis();
  }
}
#endif

static void drawScreen() {
  if (!displayOk) return;
#if defined(PIXELPOD_DISPLAY_ST7735)
  refreshArtwork();
#endif
  display.clearDisplay();
  display.setTextColor(POD_COLOR_ON);
  display.setTextSize(1);
  display.setFont(NULL);
  display.setCursor(4, 2);
#if defined(PIXELPOD_DISPLAY_ST7735)
  display.print("Pixel Pod");
#else
  display.print("POD");
#endif
  {
    bool wifiOn = WiFi.status() == WL_CONNECTED;
    bool wifiConnecting = !wifiOn && (mode == PodMode::SETUP || mode == PodMode::CONNECTING_WIFI);
    bool bridgeOn = bridgeConnected;
    bool bridgeConnecting = !bridgeOn && wifiOn && mode == PodMode::READY;
    bool studioOn = deviceWs.count() > 0;
    bool studioConnecting = false;
    drawStatusIcons(PIXELPOD_DISPLAY_WIDTH - 4, 2, wifiOn, wifiConnecting, bridgeOn, bridgeConnecting, studioOn, studioConnecting);
  }

  bool showNowPlaying = mode == PodMode::READY && playback.hasTrack && (millis() - bootMillis) >= 15000;
  if (!showNowPlaying) {
    display.setFont(NULL);
    display.setCursor(4, 16);
    display.print(displayClipped(modeName(), (PIXELPOD_DISPLAY_WIDTH - 8) / 6));
#if defined(PIXELPOD_DISPLAY_ST7735)
    drawStatusBlock(4, 30, (PIXELPOD_DISPLAY_WIDTH - 8) / 6, 12);
#else
    drawStatusBlock(2, 30, (PIXELPOD_DISPLAY_WIDTH - 4) / 6, 14);
#endif
    display.display();
    return;
  }

#if defined(PIXELPOD_DISPLAY_ST7735)
  if (artworkValid) {
    display.drawRGBBitmap(PIXELPOD_ART_X, PIXELPOD_ART_Y, artworkPixels, PIXELPOD_ART_SIZE, PIXELPOD_ART_SIZE);
  } else {
    display.fillRect(PIXELPOD_ART_X, PIXELPOD_ART_Y, PIXELPOD_ART_SIZE, PIXELPOD_ART_SIZE, POD_COLOR_OFF);
    display.drawRect(PIXELPOD_ART_X, PIXELPOD_ART_Y, PIXELPOD_ART_SIZE, PIXELPOD_ART_SIZE, POD_COLOR_MUTED);
    String label = "NO ART";
    display.setFont(NULL);
    display.setCursor(PIXELPOD_ART_X + (PIXELPOD_ART_SIZE - displayTextWidth(label)) / 2, PIXELPOD_ART_Y + 38);
    display.print(label);
  }
  display.setFont(NULL);
  drawScrollingText(playback.title, 4, 100, 120);
  display.setFont(&TomThumb);
  drawScrollingText(playback.artist, 4, 121, 106);
  drawEqualizer(116, 116);
  display.setCursor(4, 136);
  display.print(formatTimeLocal(playback.positionSeconds));
  drawRightText(formatTimeLocal(playback.durationSeconds), 124, 136);
  display.setFont(NULL);
  drawBar(4, 143, 120, 2, playback.durationSeconds > 0 ? playback.positionSeconds * 100 / playback.durationSeconds : 0);
  if (volumeOverlayShown && millis() < volumeOverlayUntil) {
    drawVolumeOverlay();
  }
#else
  display.fillRect(12, 18, 40, 40, POD_COLOR_OFF);
  display.drawRect(12, 18, 40, 40, POD_COLOR_MUTED);
  display.setFont(NULL);
  display.setCursor(22, 34);
  display.print("ART");
  drawScrollingText(playback.title, 2, 60, 60);
  display.setFont(&TomThumb);
  drawScrollingText(playback.artist, 2, 79, 48);
  drawEqualizer(54, 74);
  display.setCursor(2, 93);
  display.print(formatTimeLocal(playback.positionSeconds));
  drawRightText(formatTimeLocal(playback.durationSeconds), 62, 93);
  display.setFont(NULL);
  drawBar(2, 100, 60, 2, playback.durationSeconds > 0 ? playback.positionSeconds * 100 / playback.durationSeconds : 0);
  if (volumeOverlayShown && millis() < volumeOverlayUntil) {
    drawVolumeOverlay();
  }
#endif
  display.display();
}

static String setupPage() {
  return "<!doctype html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>"
    "<title>Pixel Pod Setup</title><style>body{font-family:-apple-system,Helvetica,Arial,sans-serif;background:#f5f5f7;color:#1d1d1f;margin:0;padding:24px}"
    ".card{max-width:520px;margin:0 auto;background:#fff;border:1px solid #e8e8ed;border-radius:18px;padding:24px}"
    "h1{margin:0 0 8px;font-size:28px}p{color:#6e6e73;line-height:1.5}label{display:block;margin:14px 0 6px;font-size:13px;font-weight:600}"
    "input,select{width:100%;padding:10px 12px;border:1px solid #d2d2d7;border-radius:10px;font-size:14px}"
    "button{margin-top:16px;padding:10px 14px;border:0;border-radius:10px;background:#0071e3;color:#fff;font-size:14px;font-weight:600;width:100%}"
    ".muted{font-size:12px;color:#6e6e73;margin-top:14px}.token{font-family:ui-monospace,Menlo,monospace;font-size:18px;color:#1d1d1f;letter-spacing:.08em}</style></head><body><div class='card'>"
    "<p style='font-size:12px;color:#6e6e73;font-weight:600;text-transform:uppercase'>Pixel Pod</p>"
    "<h1>Connect to Wi-Fi</h1><p>Choose your home Wi-Fi. Pixel Pod saves it only on this device so it can reconnect automatically.</p>"
    "<form method='POST' action='/save'><label>Wi-Fi network</label><input name='ssid' maxlength='64' required value='" + htmlEscape(wifiSsid) + "' placeholder='Wi-Fi name'>"
    "<label>Password</label><input name='pass' type='password' maxlength='64' placeholder='Wi-Fi password'>"
    "<button type='submit'>Save and connect</button></form>"
    "<p class='muted'>Pairing token: <span class='token'>" + htmlEscape(pairingToken) + "</span><br>Enter this in the Pixel Companion Bridge extension settings.</p>"
    "<p class='muted'>After saving, reconnect your phone/computer to normal Wi-Fi. Pixel Pod will show Ready when connected.</p>"
    "</div></body></html>";
}

static void handleRootRequest(AsyncWebServerRequest *request) {
  if (mode == PodMode::SETUP) request->send(200, "text/html", setupPage());
  else request->redirect("/studio/");
}

static void handleSaveRequest(AsyncWebServerRequest *request) {
  if (!isSameOriginRequest(request, true)) {
    request->send(403, "text/plain", "Origin not allowed");
    return;
  }
  String ssid = request->arg("ssid");
  String pass = request->arg("pass");
  ssid.trim();
  if (ssid.isEmpty()) {
    request->send(400, "text/plain", "SSID required");
    return;
  }
  saveWifi(ssid, pass);
  wifiSsid = ssid;
  wifiPass = pass;
  request->send(200, "text/html", "<html><body style='font-family:-apple-system,Helvetica,Arial,sans-serif;padding:24px'><h2>Saved.</h2><p>Pixel Pod is restarting and will connect to your Wi-Fi. You can close this page and reconnect your device to normal Wi-Fi.</p></body></html>");
  restartRequestedAt = millis() + 500;
}

static void handleCommandBody(AsyncWebServerRequest *request, uint8_t *data, size_t len, size_t index, size_t total) {
  static String body;
  if (index == 0) body = "";
  for (size_t i = 0; i < len; i += 1) body.concat((char)data[i]);
  if (index + len < total) return;

  if (!isSameOriginRequest(request, true)) {
    sendJson(request, 403, "{\"status\":\"REJECTED\",\"errorCode\":\"AUTH_INVALID\"}");
    return;
  }
  String contentType = request->header("Content-Type");
  contentType.toLowerCase();
  if (!contentType.startsWith("application/json")) {
    sendJson(request, 415, "{\"status\":\"REJECTED\",\"errorCode\":\"UNSUPPORTED_MEDIA_TYPE\"}");
    return;
  }

  JsonDocument doc;
  DeserializationError err = deserializeJson(doc, body);
  if (err) {
    sendJson(request, 400, "{\"status\":\"REJECTED\",\"errorCode\":\"INVALID_PAYLOAD\"}");
    return;
  }
  String action = doc["action"] | "";
  String requestId = doc["requestId"] | "";
  String commandId = doc["commandId"] | requestId;
  String source = doc["source"] | "api";
  forwardCommand(action, source, requestId, commandId);

  JsonDocument response;
  response["commandId"] = lastCommand.commandId;
  response["requestId"] = lastCommand.requestId;
  response["source"] = lastCommand.source;
  response["status"] = lastCommand.status;
  response["stateRevision"] = playback.stateRevision;
  response["errorCode"] = lastCommand.errorCode;
  String out;
  serializeJson(response, out);
  sendJson(request, 200, out);
}

static void startSetupPortal() {
  mode = PodMode::SETUP;
  WiFi.mode(WIFI_AP);
  uint32_t id = (uint32_t)(ESP.getEfuseMac() & 0xFFFF);
  apName = String(AP_PREFIX) + String(id, HEX);
  apName.toUpperCase();
  WiFi.softAP(apName.c_str());
  dns.start(53, "*", WiFi.softAPIP());
  Serial.println("Setup mode");
  Serial.print("Wi-Fi: ");
  Serial.println(apName);
  Serial.print("Setup page: http://");
  Serial.println(WiFi.softAPIP().toString());
  Serial.print("Pairing token: ");
  Serial.println(pairingToken);
  drawScreen();
}

static void startServices() {
  if (servicesStarted) return;
  configTime(0, 0, "pool.ntp.org", "time.nist.gov");
  if (MDNS.begin(MDNS_NAME)) MDNS.addService("http", "tcp", HTTP_PORT);
  servicesStarted = true;
  Serial.print("Connected. IP: ");
  Serial.println(WiFi.localIP().toString());
  Serial.print("Studio: http://");
  Serial.print(MDNS_NAME);
  Serial.println(".local/studio/");
  Serial.print("Bridge: ws://");
  Serial.print(MDNS_NAME);
  Serial.println(BRIDGE_WS_PATH);
}

static void connectWifi() {
  mode = PodMode::CONNECTING_WIFI;
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());
  lastWifiAttempt = millis();
  drawScreen();
}

static void applyVolumeDelta(int delta) {
  if (delta == 0) return;
  playback.volume = clampVolume(playback.volume + delta);
  pendingVolumeDelta += delta;
  lastVolumeSend = 0;
  volumeOverlayUntil = millis() + 1200;
  volumeOverlayShown = true;
  drawScreen();
}

static void handleButtons() {
  static bool lastPrev = HIGH, lastPlay = HIGH, lastNext = HIGH, lastEnc = HIGH;
  static unsigned long lastDebounce = 0;
  static unsigned long holdStart = 0;
  bool prev = digitalRead(PIN_BTN_PREV);
  bool play = digitalRead(PIN_BTN_PLAY);
  bool next = digitalRead(PIN_BTN_NEXT);
  bool enc = digitalRead(PIN_ENC_SW);
  unsigned long now = millis();

  if (prev == LOW && next == LOW) {
    if (holdStart == 0) holdStart = now;
    if (now - holdStart > 8000) {
      if (displayOk) {
        display.clearDisplay();
        display.setTextSize(1);
        display.setTextColor(POD_COLOR_ON);
        display.setCursor(4, 16);
        display.print(displayClipped("Resetting Wi-Fi...", (PIXELPOD_DISPLAY_WIDTH - 8) / 6));
        display.display();
      }
      clearWifi();
      delay(500);
      ESP.restart();
    }
  } else {
    holdStart = 0;
  }

  if (now - lastDebounce < 40) {
    lastPrev = prev;
    lastPlay = play;
    lastNext = next;
    lastEnc = enc;
    return;
  }
  if (lastPrev == HIGH && prev == LOW) {
    forwardCommand("PREVIOUS", "button", "");
    lastDebounce = now;
  }
  if (lastPlay == HIGH && play == LOW) {
    forwardCommand("TOGGLE_PLAY", "button", "");
    lastDebounce = now;
  }
  if (lastNext == HIGH && next == LOW) {
    forwardCommand("NEXT", "button", "");
    lastDebounce = now;
  }
  if (lastEnc == HIGH && enc == LOW) {
    forwardCommand("TOGGLE_PLAY", "encoder", "");
    lastDebounce = now;
  }
  lastPrev = prev;
  lastPlay = play;
  lastNext = next;
  lastEnc = enc;
}

static void handleEncoder() {
  encoder.tick();
  long pos = encoder.getPosition();
  if (pos != lastEncoderPos) {
    long diff = pos - lastEncoderPos;
    lastEncoderPos = pos;
    int steps = (int)diff;
    if (steps > 3) steps = 3;
    if (steps < -3) steps = -3;
    applyVolumeDelta(steps * 5);
  }
  if (pendingVolumeDelta != 0 && millis() - lastVolumeSend > 180) {
    int delta = pendingVolumeDelta;
    pendingVolumeDelta = 0;
    while (delta >= 10) {
      forwardCommand("VOLUME_UP", "encoder", "");
      delta -= 10;
    }
    while (delta <= -10) {
      forwardCommand("VOLUME_DOWN", "encoder", "");
      delta += 10;
    }
    if (delta > 0) forwardCommand("VOLUME_UP", "encoder", "");
    if (delta < 0) forwardCommand("VOLUME_DOWN", "encoder", "");
    lastVolumeSend = millis();
  }
}

void setup() {
  bootMillis = millis();
  Serial.begin(115200);
  delay(200);
  pinMode(PIN_BTN_PREV, INPUT_PULLUP);
  pinMode(PIN_BTN_PLAY, INPUT_PULLUP);
  pinMode(PIN_BTN_NEXT, INPUT_PULLUP);
  pinMode(PIN_ENC_SW, INPUT_PULLUP);

  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL);
  displayOk = initDisplay();

  LittleFS.begin(true);
  loadConfig();
  if (displayOk) drawScreen();

  deviceWs.handleHandshake([](AsyncWebServerRequest *request) {
    return isSameOriginRequest(request, true);
  });
  deviceWs.onEvent([](AsyncWebSocket *ws, AsyncWebSocketClient *client, AwsEventType type, void *arg, uint8_t *data, size_t len) {
    if (type == WS_EVT_CONNECT) {
      deviceLastSeen = millis();
      statusRefreshPending = true;
    } else if (type == WS_EVT_DISCONNECT) {
      deviceLastSeen = millis();
      statusRefreshPending = true;
    } else if (type == WS_EVT_DATA) {
      AwsFrameInfo *info = (AwsFrameInfo*)arg;
      if (!info->final || info->index != 0 || info->opcode != WS_TEXT) return;
      String text;
      text.reserve(len);
      for (size_t i = 0; i < len; i += 1) text.concat((char)data[i]);
      handleDeviceData(client, text);
    }
  });

  bridgeWs.handleHandshake([](AsyncWebServerRequest *request) {
    return isAllowedBridgeOrigin(requestOrigin(request));
  });
  bridgeWs.onEvent([](AsyncWebSocket *ws, AsyncWebSocketClient *client, AwsEventType type, void *arg, uint8_t *data, size_t len) {
    if (type == WS_EVT_CONNECT) {
      Serial.println("Bridge client connected");
    } else if (type == WS_EVT_DISCONNECT) {
      if (client->id() == bridgeClientId) {
        bridgeConnected = false;
        bridgeClientId = 0;
        controlledTab.present = false;
        broadcastDeviceState("DISCONNECTED");
        drawScreen();
      }
    } else if (type == WS_EVT_DATA) {
      AwsFrameInfo *info = (AwsFrameInfo*)arg;
      if (!info->final || info->index != 0 || info->opcode != WS_TEXT) return;
      String text;
      text.reserve(len);
      for (size_t i = 0; i < len; i += 1) text.concat((char)data[i]);
      handleBridgeData(client, text);
    } else if (type == WS_EVT_ERROR) {
      Serial.println("Bridge client error");
    }
  });

  server.on("/", HTTP_GET, handleRootRequest);
  server.on("/save", HTTP_POST, handleSaveRequest);
  server.on(STATUS_PATH, HTTP_GET, [](AsyncWebServerRequest *request) { sendJson(request, 200, buildStatusJson()); });
  server.on(NOW_PLAYING_PATH, HTTP_GET, [](AsyncWebServerRequest *request) {
    JsonDocument doc;
    fillPlaybackJson(doc.to<JsonObject>());
    String out;
    serializeJson(doc, out);
    sendJson(request, 200, out);
  });
  server.on(COMMAND_PATH, HTTP_OPTIONS, [](AsyncWebServerRequest *request) {
    if (!isSameOriginRequest(request, true)) {
      request->send(403, "application/json", "{\"status\":\"REJECTED\",\"errorCode\":\"AUTH_INVALID\"}");
      return;
    }
    AsyncWebServerResponse *response = request->beginResponse(204);
    response->addHeader("Access-Control-Allow-Methods", "POST");
    response->addHeader("Access-Control-Allow-Headers", "Content-Type");
    request->send(response);
  });
  server.on(COMMAND_PATH, HTTP_POST, [](AsyncWebServerRequest *request) {}, nullptr, handleCommandBody);
  server.onNotFound([](AsyncWebServerRequest *request) {
    if (mode == PodMode::SETUP) request->send(200, "text/html", setupPage());
    else request->send(404, "text/plain", "Not found");
  });
  server.serveStatic("/studio/", LittleFS, "/studio/").setDefaultFile("index.html");
  server.addHandler(&deviceWs);
  server.addHandler(&bridgeWs);
  server.begin();

  if (wifiSsid.isEmpty()) startSetupPortal();
  else connectWifi();
}

void loop() {
  if (restartRequestedAt && millis() >= restartRequestedAt) {
    dns.stop();
    WiFi.softAPdisconnect(true);
    WiFi.mode(WIFI_STA);
    ESP.restart();
  }
  if (mode == PodMode::SETUP) {
    dns.processNextRequest();
  } else {
    if (WiFi.status() == WL_CONNECTED) {
      if (mode != PodMode::READY) {
        mode = PodMode::READY;
        lastError = "";
        startServices();
        drawScreen();
      }
      deviceWs.cleanupClients();
      bridgeWs.cleanupClients();

      if (bridgeConnected && bridgeClientId != 0) {
        if (millis() - bridgeLastSeen > STALE_MS) {
          bridgeConnected = false;
          bridgeClientId = 0;
          controlledTab.present = false;
          broadcastDeviceState("DISCONNECTED");
          drawScreen();
        } else if (millis() - lastBridgePing > HEARTBEAT_MS) {
          sendBridgePing();
          lastBridgePing = millis();
        }
      }

      for (uint8_t i = 0; i < 16; i += 1) {
        if (!commandSlots[i].commandId.isEmpty() && commandSlots[i].status == "FORWARDED" && millis() - commandSlots[i].issuedAt > COMMAND_TIMEOUT_MS) {
          commandSlots[i].status = "TIMEOUT";
          commandSlots[i].errorCode = "COMMAND_TIMEOUT";
          if (lastCommand.commandId == commandSlots[i].commandId) lastCommand = commandSlots[i];
          broadcastCommandAck(commandSlots[i]);
        }
      }

      handleButtons();
      handleEncoder();
    } else {
      if (mode == PodMode::READY) {
        bridgeConnected = false;
        bridgeClientId = 0;
        mode = PodMode::CONNECTING_WIFI;
        lastWifiAttempt = millis();
        broadcastDeviceState("DISCONNECTED");
      }
      if (mode == PodMode::CONNECTING_WIFI && millis() - lastWifiAttempt > WIFI_CONNECT_TIMEOUT_MS) {
        lastError = "Retrying Wi-Fi";
        drawScreen();
        WiFi.disconnect();
        WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());
        lastWifiAttempt = millis();
      }
    }
  }

  if (statusRefreshPending) {
    statusRefreshPending = false;
    drawScreen();
  }

  if (volumeOverlayShown && millis() >= volumeOverlayUntil) {
    volumeOverlayShown = false;
    drawScreen();
  }

  if (millis() - lastUi > UI_TICK_MS) {
    lastUi = millis();
    static unsigned long lastDraw = 0;
    if (millis() - lastDraw > 1000) {
      lastDraw = millis();
      drawScreen();
    }
  }
}
