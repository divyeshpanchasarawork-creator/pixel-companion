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
struct AuthAttempt {
  uint32_t clientId = 0;
  uint8_t failures = 0;
  unsigned long lastAt = 0;
};
static AuthAttempt authAttempts[8];
static bool bridgeConnected = false;
static uint32_t bridgeClientId = 0;
static unsigned long bridgeLastSeen = 0;
static unsigned long playbackObservedMs = 0;
static unsigned long lastBridgePing = 0;
static unsigned long bootMillis = 0;
static unsigned long deviceConnectedAt = 0;
static unsigned long lastUi = 0;
static unsigned long lastWifiAttempt = 0;
static unsigned long nextWifiRetryAt = 0;
static uint8_t wifiRetryCount = 0;
static bool wifiWasConnected = false;
static volatile bool wifiStateDirty = false;
static bool displayOk = false;
static bool servicesStarted = false;
static String lastError;
static unsigned long volumeOverlayUntil = 0;
static bool volumeOverlayShown = false;
static portMUX_TYPE buttonMux = portMUX_INITIALIZER_UNLOCKED;
static volatile uint32_t pendingBridgeDisconnectId = 0;
static volatile bool pendingBridgeCleanup = false;
static volatile bool pendingBridgePong = false;
static volatile unsigned long long pendingBridgePongTs = 0;
static SemaphoreHandle_t stateMutex = nullptr;
static const uint8_t TEXT_QUEUE_SIZE = 6;
struct TextEvent {
  uint32_t clientId = 0;
  String text;
};
static TextEvent deviceTextQueue[TEXT_QUEUE_SIZE];
static volatile uint8_t deviceTextHead = 0;
static volatile uint8_t deviceTextTail = 0;
static TextEvent bridgeTextQueue[TEXT_QUEUE_SIZE];
static volatile uint8_t bridgeTextHead = 0;
static volatile uint8_t bridgeTextTail = 0;

static const uint8_t UI_DIRTY_HEADER = 0x01;
static const uint8_t UI_DIRTY_ART = 0x02;
static const uint8_t UI_DIRTY_TITLE = 0x04;
static const uint8_t UI_DIRTY_ARTIST = 0x08;
static const uint8_t UI_DIRTY_TIME = 0x10;
static const uint8_t UI_DIRTY_PROGRESS = 0x20;
static const uint8_t UI_DIRTY_OVERLAY = 0x40;
static const uint8_t UI_DIRTY_ALL = 0xFF;

struct UiCache {
  uint8_t dirty = UI_DIRTY_ALL;
  bool nowPlayingLayout = false;
  String statusSignature;
  bool wifiOn = false;
  bool wifiConnecting = false;
  bool bridgeOn = false;
  bool bridgeConnecting = false;
  bool studioOn = false;
  bool headerBlink = false;
  bool artValid = false;
  String artUrl;
  String title;
  int titleOffset = -1;
  unsigned long titleMarqueeStart = 0;
  String artist;
  int artistOffset = -1;
  unsigned long artistMarqueeStart = 0;
  int positionSeconds = -1;
  int durationSeconds = -1;
  int progressPercent = -1;
  bool overlayShown = false;
  int overlayVolume = -1;
};
static UiCache uiCache;

static volatile uint8_t pendingButtons = 0;

#if defined(PIXELPOD_DISPLAY_ST7735)
static uint16_t *artworkPixels = nullptr;
static uint16_t *artworkDecodePixels = nullptr;
static uint8_t *artworkBuffer = nullptr;
static int artworkCropX = 0;
static int artworkCropY = 0;
static bool artworkValid = false;
static bool artworkHasImage = false;
static volatile bool artworkBusy = false;
static volatile bool statePublishPending = false;
static const uint8_t ACK_QUEUE_SIZE = 16;
static CommandRecord ackQueue[ACK_QUEUE_SIZE];
static volatile uint8_t ackHead = 0;
static volatile uint8_t ackTail = 0;
static volatile bool deviceStatePending = false;
static String pendingDeviceState;
static String artworkRequestedUrl;
static String artworkLoadedUrl;
static String artworkFailedUrl;
static unsigned long artworkFailedAt = 0;
static JPEGDEC jpeg;
static SemaphoreHandle_t artworkMutex = nullptr;
#endif

static void drawScreen(bool force = false);
static void markBridgeSeen();
static void markUiDirty();
static void markUiRegionDirty(uint8_t region);

static void stateLock() {
  if (stateMutex) xSemaphoreTakeRecursive(stateMutex, portMAX_DELAY);
}

static void stateUnlock() {
  if (stateMutex) xSemaphoreGiveRecursive(stateMutex);
}
static void handleButtons();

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

static bool validAckStatus(const String &status) {
  return status == "ACCEPTED" || status == "EXECUTED" || status == "FAILED" ||
         status == "REJECTED" || status == "DUPLICATE" || status == "UNSUPPORTED" ||
         status == "NO_PLAYER" || status == "TIMEOUT";
}

static bool isLocalHost(const String &host) {
  String lower = host;
  lower.toLowerCase();
  int colon = lower.indexOf(':');
  if (colon > 0) lower = lower.substring(0, colon);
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

static bool isDeviceHost(const String &host) {
  if (host.isEmpty()) return false;
  if (host == "pixelpod.local" || host == "192.168.4.1") return true;
  if (WiFi.status() == WL_CONNECTED && host == WiFi.localIP().toString()) return true;
  if ((WiFi.getMode() & WIFI_MODE_AP) && host == WiFi.softAPIP().toString()) return true;
  return false;
}

static bool isSameOriginRequest(AsyncWebServerRequest *request, bool requireOrigin = false) {
  String origin = requestOrigin(request);
  if (origin.isEmpty() || origin == "null") return !requireOrigin;
  origin.toLowerCase();
  String authority;
  const char* schemes[] = { "http://", "https://", "ws://", "wss://" };
  for (uint8_t i = 0; i < 4; i += 1) {
    String prefix = schemes[i];
    if (origin.startsWith(prefix)) {
      authority = origin.substring(prefix.length());
      break;
    }
  }
  if (authority.isEmpty()) return false;
  int slash = authority.indexOf('/');
  if (slash >= 0) authority = authority.substring(0, slash);
  int at = authority.indexOf('@');
  if (at >= 0) return false;
  return isDeviceHost(authority);
}

static bool wsBroadcastSafe() {
  return !artworkBusy && ESP.getFreeHeap() >= 60000;
}

static void serializeWs(AsyncWebSocket &ws, JsonDocument &doc) {
  if (!wsBroadcastSafe()) {
    statePublishPending = true;
    return;
  }
  String out;
  serializeJson(doc, out);
  ws.textAll(out);
}

static void serializeClient(AsyncWebSocketClient *client, JsonDocument &doc) {
  if (!client || ESP.getFreeHeap() < 40000) return;
  String out;
  serializeJson(doc, out);
  client->text(out);
}

static bool sendToBridgeClient(JsonDocument &doc) {
  if (!bridgeConnected || bridgeClientId == 0) return false;
  AsyncWebSocketClient *client = bridgeWs.client(bridgeClientId);
  if (!client || client->status() != WS_CONNECTED) {
    Serial.printf("[BRIDGE] send skip: client missing id=%lu\n", (unsigned long)bridgeClientId);
    return false;
  }
  if (client->queueIsFull()) {
    Serial.printf("[BRIDGE] send skip: queue full id=%lu\n", (unsigned long)bridgeClientId);
    return false;
  }
  String out;
  serializeJson(doc, out);
  const bool ok = client->text(out);
  if (!ok) Serial.printf("[BRIDGE] send fail: text() false id=%lu len=%u\n", (unsigned long)bridgeClientId, (unsigned)out.length());
  return ok;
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
  if (!client && !wsBroadcastSafe()) {
    statePublishPending = true;
    return;
  }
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
  if (!wsBroadcastSafe()) {
    stateLock();
    pendingDeviceState = state;
    deviceStatePending = true;
    stateUnlock();
    return;
  }
  for (AsyncWebSocketClient &entry : deviceWs.getClients()) {
    AsyncWebSocketClient *client = &entry;
    sendDeviceState(client, state);
  }
}

static void broadcastCommandAck(const CommandRecord &record) {
  if (record.commandId.isEmpty()) return;
  if (!wsBroadcastSafe()) {
    stateLock();
    uint8_t next = (ackHead + 1) % ACK_QUEUE_SIZE;
    if (next == ackTail) ackTail = (ackTail + 1) % ACK_QUEUE_SIZE;
    ackQueue[ackHead] = record;
    ackHead = next;
    stateUnlock();
    return;
  }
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

static CommandRecord* findCommandByRequestId(const String &requestId) {
  if (requestId.isEmpty()) return nullptr;
  for (uint8_t i = 0; i < 16; i += 1) {
    if (commandSlots[i].requestId == requestId) return &commandSlots[i];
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
  for (AsyncWebSocketClient &client : deviceWs.getClients()) {
    JsonObject entry = devices.add<JsonObject>();
    entry["id"] = String(client.id());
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

static void resetBridgeSession(const char* reason, bool notifyDevices) {
  const bool wasConnected = bridgeConnected || bridgeClientId != 0 || playback.hasTrack || controlledTab.present;
  const uint32_t oldClientId = bridgeClientId;
  bridgeConnected = false;
  bridgeClientId = 0;
  bridgeLastSeen = 0;
  playbackObservedMs = 0;
  lastBridgePing = 0;
  controlledTab = ControlledTab();
  playback.hasTrack = false;
  playback.id = "";
  playback.title = "Unknown title";
  playback.artist = "Unknown artist";
  playback.album = "YouTube Music";
  playback.artworkUrl = "";
  playback.playbackState = "PAUSED";
  playback.positionSeconds = 0;
  playback.durationSeconds = 0;
  playback.lastObservedAt = "";
  playback.stateSeq = 0;
  playback.stateRevision = 0;
#if defined(PIXELPOD_DISPLAY_ST7735)
  artworkRequestedUrl = "";
  artworkLoadedUrl = "";
  artworkFailedUrl = "";
  artworkFailedAt = 0;
  artworkValid = false;
  artworkHasImage = false;
  if (artworkMutex && xSemaphoreTake(artworkMutex, pdMS_TO_TICKS(50)) == pdTRUE) {
    if (artworkPixels) memset(artworkPixels, 0, PIXELPOD_ART_SIZE * PIXELPOD_ART_SIZE * sizeof(uint16_t));
    xSemaphoreGive(artworkMutex);
  }
#endif
  for (uint8_t i = 0; i < 16; i += 1) {
    if (commandSlots[i].status == "FORWARDED" || commandSlots[i].status == "QUEUED") {
      commandSlots[i].status = "FAILED";
      commandSlots[i].errorCode = "BRIDGE_DISCONNECTED";
      if (lastCommand.commandId == commandSlots[i].commandId) lastCommand = commandSlots[i];
      broadcastCommandAck(commandSlots[i]);
    }
  }
  lastAck = CommandAck();
  if (notifyDevices && wasConnected) broadcastDeviceState("DISCONNECTED");
  if (wasConnected) {
    Serial.printf("[BRIDGE] session reset: %s\n", reason ? reason : "unknown");
    markUiDirty();
  }
  if (oldClientId != 0) {
    AsyncWebSocketClient *old = bridgeWs.client(oldClientId);
    if (old && old->status() == WS_CONNECTED) {
      old->close();
    }
  }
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
    Serial.printf("[CMD] reject %s no bridge\n", action.c_str());
    broadcastCommandAck(record);
    return;
  }

  JsonDocument doc;
  doc["protocolVersion"] = 1;
  doc["type"] = "BRIDGE_COMMAND";
  doc["commandId"] = record.commandId;
  doc["requestId"] = record.requestId;
  doc["action"] = action;
  doc["issuedAt"] = isoNow();
  doc["source"] = source;
  doc["expiresAt"] = isoNowOffset(3);
  if (!sendToBridgeClient(doc)) {
    record.status = "FAILED";
    record.errorCode = "BRIDGE_SEND_FAILED";
    lastCommand = record;
    Serial.printf("[CMD] send failed %s\n", action.c_str());
    broadcastCommandAck(record);
    return;
  }
  record.status = "FORWARDED";
  record.errorCode = "OK";
  lastCommand = record;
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
  if (!sendToBridgeClient(doc)) {
    Serial.println("[BRIDGE] ping send failed");
  }
}

static void applyBridgeState(JsonObject player, unsigned long seq, const String &observedAt) {
  if (seq <= playback.stateSeq) return;
  playback.stateSeq = seq;
  playback.stateRevision += 1;

  String title = player["title"] | "Unknown title";
  String artist = player["artist"] | "Unknown artist";
  String artworkUrl = player["artworkUrl"] | "";
  int positionSeconds = player["positionSeconds"] | 0;
  int durationSeconds = player["durationSeconds"] | 0;
  int volume = playback.volume;
  if (!player["volume0_100"].isNull()) volume = player["volume0_100"] | volume;
  else if (!player["volume"].isNull()) volume = player["volume"] | volume;
  volume = clampVolume(volume);

  uint8_t dirty = 0;
  if (title != playback.title) dirty |= UI_DIRTY_TITLE;
  if (artist != playback.artist) dirty |= UI_DIRTY_ARTIST;
  if (artworkUrl != playback.artworkUrl) {
    dirty |= UI_DIRTY_ART;
#if defined(PIXELPOD_DISPLAY_ST7735)
    artworkRequestedUrl = "";
    artworkLoadedUrl = "";
    artworkFailedUrl = "";
    artworkFailedAt = 0;
    artworkValid = false;
    artworkHasImage = false;
#endif
  }
  if (positionSeconds != playback.positionSeconds || durationSeconds != playback.durationSeconds) dirty |= UI_DIRTY_TIME | UI_DIRTY_PROGRESS;
  if (volume != playback.volume && volumeOverlayShown && millis() < volumeOverlayUntil) dirty |= UI_DIRTY_OVERLAY;

  playback.id = player["id"] | "";
  if (playback.id.isEmpty()) playback.id = player["mediaKey"] | "";
  playback.title = title;
  playback.artist = artist;
  playback.album = player["album"] | "YouTube Music";
  playback.artworkUrl = artworkUrl;
  playback.playbackState = player["playbackState"] | "PAUSED";
  playback.volume = volume;
  playback.positionSeconds = positionSeconds;
  playback.durationSeconds = durationSeconds;
  playback.lastObservedAt = observedAt.isEmpty() ? isoNow() : observedAt;
  playbackObservedMs = millis();
  playback.hasTrack = true;
  if (dirty) markUiRegionDirty(dirty);
}

static AuthAttempt &authFailureSlot(uint32_t clientId) {
  AuthAttempt *oldest = &authAttempts[0];
  for (uint8_t i = 0; i < 8; i += 1) {
    if (authAttempts[i].clientId == clientId) return authAttempts[i];
    if (authAttempts[i].lastAt < oldest->lastAt) oldest = &authAttempts[i];
  }
  *oldest = AuthAttempt();
  oldest->clientId = clientId;
  return *oldest;
}

static void clearAuthFailures(uint32_t clientId) {
  for (uint8_t i = 0; i < 8; i += 1) {
    if (authAttempts[i].clientId == clientId) authAttempts[i] = AuthAttempt();
  }
}

static void handleBridgeHello(AsyncWebSocketClient *client, JsonDocument &doc) {
  String token = doc["auth"]["pairingToken"] | "";
  AuthAttempt &attempt = authFailureSlot(client->id());
  if (attempt.failures >= 5 && millis() - attempt.lastAt < 10000) {
    sendBridgeError(client, "AUTH_INVALID", "Too many failed pairing attempts", "");
    client->close();
    return;
  }
  if (token.isEmpty()) {
    attempt.failures += 1;
    attempt.lastAt = millis();
    sendBridgeWelcome(client, false, "AUTH_REQUIRED");
    sendBridgeError(client, "AUTH_REQUIRED", "Pairing token required", "");
    client->close();
    return;
  }
  if (!constantTimeEquals(token, pairingToken)) {
    attempt.failures += 1;
    attempt.lastAt = millis();
    sendBridgeWelcome(client, false, "AUTH_INVALID");
    sendBridgeError(client, "AUTH_INVALID", "Pairing token does not match", "");
    client->close();
    return;
  }

  clearAuthFailures(client->id());
  if (bridgeConnected && bridgeClientId != 0 && bridgeClientId != client->id()) {
    AsyncWebSocketClient *old = bridgeWs.client(bridgeClientId);
    if (old && old->status() == WS_CONNECTED) old->close();
  }
  bridgeConnected = true;
  bridgeClientId = client->id();
  bridgeLastSeen = millis();
  playbackObservedMs = 0;
  lastBridgePing = millis();
  playback.stateSeq = 0;
  playback.stateRevision = 0;
  playback.hasTrack = false;
  controlledTab = ControlledTab();
#if defined(PIXELPOD_DISPLAY_ST7735)
  artworkRequestedUrl = "";
  artworkLoadedUrl = "";
  artworkFailedUrl = "";
  artworkFailedAt = 0;
  artworkValid = false;
  artworkHasImage = false;
#endif
  lastAck = CommandAck();
  Serial.printf("[BRIDGE] hello accepted client=%u\n", (unsigned)bridgeClientId);
  sendBridgeWelcome(client, true, nullptr);
  broadcastDeviceState("CONNECTED");
  publishCurrentState();
  markUiDirty();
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
    bool transientNoPlayer = (reason == "no-player" || reason == "no-state" || reason == "no-state-after-command" || reason == "stale");
    bool recentTrack = playback.hasTrack && playbackObservedMs > 0 && (millis() - playbackObservedMs < 10000);
    if (transientNoPlayer && recentTrack) {
      publishCurrentState();
      return;
    }
    playback.hasTrack = false;
    playbackObservedMs = 0;
    playback.title = "Unknown title";
    playback.artist = "Unknown artist";
    playback.artworkUrl = "";
    playback.positionSeconds = 0;
    playback.durationSeconds = 0;
#if defined(PIXELPOD_DISPLAY_ST7735)
    artworkRequestedUrl = "";
    artworkLoadedUrl = "";
    artworkFailedUrl = "";
    artworkFailedAt = 0;
    artworkValid = false;
    artworkHasImage = false;
#endif
    markUiDirty();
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

  String commandId = doc["commandId"] | "";
  String requestId = doc["requestId"] | commandId;
  CommandRecord *record = commandId.isEmpty() ? nullptr : findCommand(commandId);
  if (!record && (commandId.isEmpty() || requestId != commandId)) record = findCommandByRequestId(requestId);
  if (!record) return;

  String status = doc["status"] | "";
  if (status.isEmpty()) status = (doc["ok"] | false) ? "EXECUTED" : "FAILED";
  if (!validAckStatus(status)) status = "FAILED";

  lastAck.present = true;
  lastAck.commandId = record->commandId;
  lastAck.requestId = requestId.isEmpty() ? record->requestId : requestId;
  lastAck.action = record->action;
  lastAck.status = status;
  String defaultErrorCode = "COMMAND_FAILED";
  if (status == "EXECUTED" || status == "DUPLICATE" || status == "ACCEPTED") defaultErrorCode = "OK";
  else if (status == "UNSUPPORTED") defaultErrorCode = "UNSUPPORTED_ACTION";
  else if (status == "NO_PLAYER") defaultErrorCode = "NO_PLAYER";
  lastAck.errorCode = doc["errorCode"] | defaultErrorCode;
  lastAck.errorMessage = doc["errorMessage"] | "";
  if (lastAck.errorMessage.isEmpty()) lastAck.errorMessage = doc["error"] | "";
  lastAck.at = millis();

  if (status == "ACCEPTED") {
    CommandRecord interim = *record;
    interim.status = status;
    interim.errorCode = lastAck.errorCode;
    broadcastCommandAck(interim);
    return;
  }
  record->status = status;
  record->errorCode = lastAck.errorCode;
  lastCommand = *record;
  broadcastCommandAck(*record);
}

static void handleBridgeData(AsyncWebSocketClient *client, const String &text) {
  JsonDocument doc;
  DeserializationError err = deserializeJson(doc, text);
  if (err) {
    sendBridgeError(client, "INVALID_PAYLOAD", "Message is not valid JSON", "");
    return;
  }
  if ((doc["protocolVersion"] | 0) != 1) {
    sendBridgeError(client, "UNSUPPORTED_PROTOCOL", "Unsupported protocol version", "");
    return;
  }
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
  else if (strcmp(type, "BRIDGE_PONG") == 0) {
    pendingBridgePongTs = doc["ts"] | (unsigned long long)millis();
    pendingBridgePong = true;
  }
}



static void markBridgeSeen() {
  bridgeLastSeen = millis();
}

static void markUiRegionDirty(uint8_t region) {
  stateLock();
  uiCache.dirty |= region;
  stateUnlock();
}

static void markUiDirty() {
  stateLock();
  uiCache.dirty = UI_DIRTY_ALL;
  stateUnlock();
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

static void clearPodDisplay() {
#if defined(PIXELPOD_DISPLAY_ST7735)
  display.fillScreen(POD_COLOR_OFF);
#else
  display.clearDisplay();
#endif
}

static void presentPodDisplay() {
#if defined(PIXELPOD_DISPLAY_ST7735)
#else
  display.display();
#endif
}

static bool initDisplay() {
#if defined(PIXELPOD_DISPLAY_ST7735)
  if (!artworkMutex) {
    artworkMutex = xSemaphoreCreateMutex();
  }
  if (!artworkPixels) {
    artworkPixels = (uint16_t*)malloc(PIXELPOD_ART_SIZE * PIXELPOD_ART_SIZE * sizeof(uint16_t));
  }
  if (!artworkDecodePixels) {
    artworkDecodePixels = (uint16_t*)malloc(PIXELPOD_ART_SIZE * PIXELPOD_ART_SIZE * sizeof(uint16_t));
  }
  if (!artworkBuffer) {
    artworkBuffer = (uint8_t*)malloc(PIXELPOD_ARTWORK_MAX_BYTES);
  }
  if (!artworkMutex || !artworkPixels || !artworkDecodePixels || !artworkBuffer) {
    if (artworkPixels) { free(artworkPixels); artworkPixels = nullptr; }
    if (artworkDecodePixels) { free(artworkDecodePixels); artworkDecodePixels = nullptr; }
    if (artworkBuffer) { free(artworkBuffer); artworkBuffer = nullptr; }
    return false;
  }
  memset(artworkPixels, 0, PIXELPOD_ART_SIZE * PIXELPOD_ART_SIZE * sizeof(uint16_t));
  memset(artworkDecodePixels, 0, PIXELPOD_ART_SIZE * PIXELPOD_ART_SIZE * sizeof(uint16_t));
  pinMode(PIN_TFT_BL, OUTPUT);
  digitalWrite(PIN_TFT_BL, LOW);
  pinMode(PIN_TFT_CS, OUTPUT);
  digitalWrite(PIN_TFT_CS, HIGH);
  SPI.begin(PIN_TFT_SCLK, PIN_TFT_MISO, PIN_TFT_MOSI, PIN_TFT_CS);
  display.initR(tftInitTab());
  display.setSPISpeed(20000000);
  display.setRotation(0);
  display.fillScreen(POD_COLOR_OFF);
  delay(50);
  digitalWrite(PIN_TFT_BL, HIGH);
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

static void drawScrollingText(const String &text, int x, int y, int width, unsigned long start) {
  int textWidth = displayTextWidth(text);
  if (textWidth <= width || width <= 0) {
    display.setCursor(x, y);
    display.print(displayClipped(text, width / 6));
    return;
  }
  String padded = text + "   ";
  int cycle = displayTextWidth(padded);
  if (cycle < 1) cycle = textWidth + 18;
  int offset = (int)(((millis() - start) / 80UL) % (unsigned long)cycle);
  const int yTop = y - 10;
  display.setTextWrap(false);
#if !defined(PIXELPOD_DISPLAY_ST7735)
  display.fillRect(x, yTop, width, 12, POD_COLOR_OFF);
#endif
  for (int pass = 0; pass < 3; pass += 1) {
    int drawX = x - offset + (pass * cycle);
    if (drawX > x + width) break;
    if (drawX + textWidth < x) continue;
    display.setCursor(drawX, y);
    display.print(text);
  }
}

static void drawBar(int x, int y, int width, int height, int percent) {
  if (width < 2 || height < 2) return;
  display.drawRect(x, y, width, height, POD_COLOR_ON);
  int fill = (width - 2) * percent / 100;
  if (fill > 0) display.fillRect(x + 1, y + 1, fill, height - 2, POD_COLOR_ON);
}

static void drawVolumeOverlay() {
#if defined(PIXELPOD_DISPLAY_ST7735)
  const int x = 8;
  const int y = PIXELPOD_VOLUME_Y;
  const int w = 112;
  const int h = PIXELPOD_VOLUME_H;
  display.fillRect(x, y, w, h, POD_COLOR_OFF);
  display.drawRect(x, y, w, h, POD_COLOR_ON);
  display.setFont(&TomThumb);
  display.setCursor(x + 4, y + 9);
  display.print("VOL");
  String value = String(playback.volume) + "%";
  drawRightText(value, x + w - 4, y + 9);
  display.setFont(NULL);
  drawBar(x + 24, y + 5, w - 50, 4, playback.volume);
#else
  const int x = 1;
  const int y = 114;
  const int w = 62;
  const int h = 12;
  display.fillRect(x, y, w, h, POD_COLOR_OFF);
  display.drawRect(x, y, w, h, POD_COLOR_ON);
  display.setFont(&TomThumb);
  display.setCursor(x + 3, y + 9);
  display.print("VOL");
  String value = String(playback.volume) + "%";
  drawRightText(value, x + w - 3, y + 9);
  display.setFont(NULL);
  drawBar(x + 20, y + 4, w - 38, 3, playback.volume);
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

static String normalizeArtworkUrl(const String &url) {
  if (!url.startsWith("https://")) return url;
  int start = url.indexOf("://") + 3;
  int slash = url.indexOf('/', start);
  if (slash < 0) return url;
  String host = url.substring(start, slash);
  host.toLowerCase();
  if (!host.endsWith(".googleusercontent.com") && host != "googleusercontent.com") return url;
  int eq = url.lastIndexOf('=');
  if (eq <= slash) return url;
  String suffix = url.substring(eq + 1);
  if (suffix.length() == 0 || (suffix[0] != 'w' && suffix[0] != 's')) return url;
  char suffixBuf[24];
  snprintf(suffixBuf, sizeof(suffixBuf), "=w%d-h%d-l90-rj",
           (int)PIXELPOD_ART_SIZE, (int)PIXELPOD_ART_SIZE);
  return url.substring(0, eq) + suffixBuf;
}

static bool isAllowedArtworkHost(const String &url) {
  if (!url.startsWith("https://")) return false;
  int start = url.indexOf("://") + 3;
  int end = url.length();
  for (int i = start; i < url.length(); i += 1) {
    char c = url.charAt(i);
    if (c == '/' || c == '?' || c == '#') {
      end = i;
      break;
    }
  }
  String authority = url.substring(start, end);
  authority.toLowerCase();
  if (authority.isEmpty() || authority.indexOf('@') >= 0 || authority.indexOf('\\') >= 0) return false;
  if (authority.charAt(0) == '[') return false;
  String host = authority;
  int colon = authority.indexOf(':');
  if (colon >= 0) {
    host = authority.substring(0, colon);
    if (authority.substring(colon + 1) != "443") return false;
  }
  if (host.isEmpty() || host.endsWith(".")) return false;
  for (int i = 0; i < host.length(); i += 1) {
    char c = host.charAt(i);
    bool okChar = (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '.' || c == '-';
    if (!okChar) return false;
  }
  static const char* allowed[] = {
    "i.ytimg.com", "img.youtube.com", "ytimg.googleusercontent.com",
    "yt3.googleusercontent.com", "yt4.googleusercontent.com",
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
  int stride = draw->iWidth;
  int validWidth = draw->iWidthUsed;
  if (stride <= 0 || validWidth <= 0 || draw->iHeight <= 0) return 1;
  int sx0 = draw->x > artworkCropX ? draw->x : artworkCropX;
  int sy0 = draw->y > artworkCropY ? draw->y : artworkCropY;
  int sx1 = draw->x + validWidth;
  int sy1 = draw->y + draw->iHeight;
  int cropEndX = artworkCropX + PIXELPOD_ART_SIZE;
  int cropEndY = artworkCropY + PIXELPOD_ART_SIZE;
  if (sx1 > cropEndX) sx1 = cropEndX;
  if (sy1 > cropEndY) sy1 = cropEndY;
  int copyWidth = sx1 - sx0;
  if (copyWidth <= 0 || sy1 <= sy0) return 1;
  for (int sy = sy0; sy < sy1; sy += 1) {
    uint16_t *src = draw->pPixels + (sy - draw->y) * stride + (sx0 - draw->x);
    uint16_t *dst = artworkDecodePixels + (sy - artworkCropY) * PIXELPOD_ART_SIZE + (sx0 - artworkCropX);
    memcpy(dst, src, copyWidth * sizeof(uint16_t));
  }
  return 1;
}

static void refreshArtwork() {
  if (!artworkPixels || !artworkDecodePixels || !artworkBuffer) return;
  const String originalUrl = playback.artworkUrl;
  const String url = normalizeArtworkUrl(originalUrl);
  if (!bridgeConnected || !playback.hasTrack || url.isEmpty() || WiFi.status() != WL_CONNECTED) {
    if (url != artworkRequestedUrl || artworkHasImage) {
      artworkRequestedUrl = url;
      artworkValid = false;
      artworkHasImage = false;
      artworkLoadedUrl = "";
      artworkFailedUrl = "";
      artworkFailedAt = 0;
      memset(artworkPixels, 0, PIXELPOD_ART_SIZE * PIXELPOD_ART_SIZE * sizeof(uint16_t));
      markUiRegionDirty(UI_DIRTY_ART);
    }
    return;
  }
  if (url != artworkRequestedUrl) {
    artworkRequestedUrl = url;
    artworkValid = false;
    artworkHasImage = false;
    artworkLoadedUrl = "";
    artworkFailedUrl = "";
    artworkFailedAt = 0;
    memset(artworkPixels, 0, PIXELPOD_ART_SIZE * PIXELPOD_ART_SIZE * sizeof(uint16_t));
    markUiRegionDirty(UI_DIRTY_ART);
  }
  bool failedThisUrl = (url == artworkFailedUrl && artworkFailedAt && millis() - artworkFailedAt < PIXELPOD_ARTWORK_RETRY_MS);
  if (artworkHasImage && artworkValid && url == artworkLoadedUrl) return;
  if (artworkBusy || failedThisUrl) return;
  if (url.length() > PIXELPOD_ARTWORK_URL_MAX || !isAllowedArtworkHost(url)) {
    artworkFailedUrl = url;
    artworkFailedAt = millis();
    Serial.printf("[ART] reject url len=%u host-ok=%d\n", (unsigned)url.length(), (int)isAllowedArtworkHost(url));
    return;
  }
  if (ESP.getFreeHeap() < 70000) {
    artworkFailedUrl = url;
    artworkFailedAt = millis();
    Serial.printf("[ART] skip low heap=%u\n", (unsigned)ESP.getFreeHeap());
    return;
  }

  artworkBusy = true;
  Serial.printf("[ART] start heap=%u title=%s\n", (unsigned)ESP.getFreeHeap(), playback.title.c_str());
  Serial.printf("[ART] url %s\n", url.c_str());
  if (originalUrl != url) Serial.printf("[ART] orig %s\n", originalUrl.c_str());
  bool opened = false;
  bool ok = false;
  unsigned long artStarted = millis();
  size_t fetchedBytes = 0;
  int httpCode = -1;
  int contentSize = -1;
  memset(artworkDecodePixels, 0, PIXELPOD_ART_SIZE * PIXELPOD_ART_SIZE * sizeof(uint16_t));
  WiFiClientSecure client;
  client.setCACert(PIXELPOD_GOOGLE_ROOTS);
  client.setHandshakeTimeout(3);
  client.setTimeout(3);
  HTTPClient http;
  http.setReuse(false);
  http.setConnectTimeout(1200);
  http.setTimeout(1200);
  http.setFollowRedirects(HTTPC_DISABLE_FOLLOW_REDIRECTS);
  http.setUserAgent("PixelPod/0.2.0");
  feedLoopWDT();

  if (http.begin(client, url)) {
    feedLoopWDT();
    int code = http.GET();
    feedLoopWDT();
    httpCode = code;
    contentSize = http.getSize();
    int size = contentSize;
    if (code == HTTP_CODE_OK) {
      WiFiClient *stream = http.getStreamPtr();
      size_t total = 0;
      unsigned long fetchStart = millis();
      unsigned long lastData = fetchStart;
      while (total < PIXELPOD_ARTWORK_MAX_BYTES) {
        size_t available = stream->available();
        if (available == 0) {
          if (!http.connected() && total > 0) break;
          if ((millis() - lastData) > 400) break;
          if ((millis() - fetchStart) > 1500) break;
          delay(2);
          feedLoopWDT();
          yield();
          continue;
        }
        size_t want = available;
        size_t maxWant = PIXELPOD_ARTWORK_MAX_BYTES - total;
        if (want > maxWant) want = maxWant;
        if (size > 0) {
          size_t remaining = (size_t)size - total;
          if (want > remaining) want = remaining;
        }
        int got = stream->readBytes(artworkBuffer + total, want);
        if (got <= 0) break;
        total += (size_t)got;
        fetchedBytes = total;
        lastData = millis();
        if (size > 0 && total >= (size_t)size) break;
        if ((millis() - fetchStart) > 1500) break;
        feedLoopWDT();
        yield();
      }
      if (total > 4 && artworkBuffer[0] == 0xFF && artworkBuffer[1] == 0xD8) {
        if (jpeg.openRAM(artworkBuffer, (int)total, jpegDrawCallback)) {
          opened = true;
          int imageWidth = jpeg.getWidth();
          int imageHeight = jpeg.getHeight();
          if (imageWidth > 0 && imageHeight > 0) {
            static const int scaleOptions[] = {0, JPEG_SCALE_HALF, JPEG_SCALE_QUARTER, JPEG_SCALE_EIGHTH};
            static const int scaleShifts[] = {0, 1, 2, 3};
            int decodeOption = 0;
            int scaleShift = 0;
            int scaledWidth = imageWidth;
            int scaledHeight = imageHeight;
            for (int i = 1; i < 4; i += 1) {
              int candidateWidth = (imageWidth + ((1 << scaleShifts[i]) - 1)) >> scaleShifts[i];
              int candidateHeight = (imageHeight + ((1 << scaleShifts[i]) - 1)) >> scaleShifts[i];
              if (candidateWidth >= PIXELPOD_ART_SIZE && candidateHeight >= PIXELPOD_ART_SIZE) {
                decodeOption = scaleOptions[i];
                scaleShift = scaleShifts[i];
                scaledWidth = candidateWidth;
                scaledHeight = candidateHeight;
              }
            }
            int cropSize = PIXELPOD_ART_SIZE;
            if (scaledWidth < cropSize) cropSize = scaledWidth;
            if (scaledHeight < cropSize) cropSize = scaledHeight;
            artworkCropX = scaledWidth > cropSize ? ((scaledWidth - cropSize) / 2) : 0;
            artworkCropY = scaledHeight > cropSize ? ((scaledHeight - cropSize) / 2) : 0;
            if (artworkCropX + cropSize > scaledWidth) artworkCropX = scaledWidth - cropSize;
            if (artworkCropY + cropSize > scaledHeight) artworkCropY = scaledHeight - cropSize;
            Serial.printf("[ART] decode size=%dx%d scale=1/%d crop=%d@%d,%d\n", imageWidth, imageHeight, 1 << scaleShift, cropSize, artworkCropX, artworkCropY);
            jpeg.setPixelType(RGB565_LITTLE_ENDIAN);
            ok = jpeg.decode(0, 0, decodeOption) == 1;
          }
        }
      }
    }
  }

  if (opened) jpeg.close();
  http.end();
  client.stop();
  feedLoopWDT();
  artworkBusy = false;
  if (ok) {
    if (artworkMutex && xSemaphoreTake(artworkMutex, pdMS_TO_TICKS(50)) == pdTRUE) {
      uint16_t *swap = artworkPixels;
      artworkPixels = artworkDecodePixels;
      artworkDecodePixels = swap;
      xSemaphoreGive(artworkMutex);
    }
    artworkValid = true;
    artworkHasImage = true;
    artworkLoadedUrl = url;
    artworkFailedUrl = "";
    artworkFailedAt = 0;
    Serial.printf("[ART] ok %uB %lums heap=%u\n", (unsigned)fetchedBytes, millis() - artStarted, (unsigned)ESP.getFreeHeap());
  } else {
    artworkFailedUrl = url;
    artworkFailedAt = millis();
    if (!artworkValid || url != artworkLoadedUrl) {
      artworkValid = false;
      artworkHasImage = false;
    }
    Serial.printf("[ART] fail code=%d size=%d bytes=%u %lums heap=%u err=%s keep=%d\n", httpCode, contentSize, (unsigned)fetchedBytes, millis() - artStarted, (unsigned)ESP.getFreeHeap(), http.errorToString(httpCode).c_str(), (int)(artworkValid && url == artworkLoadedUrl));
  }
  markUiRegionDirty(UI_DIRTY_ART);
}
#endif

static int marqueeOffset(const String &text, int width, unsigned long start) {
  int textWidth = displayTextWidth(text);
  if (textWidth <= width || width <= 0) return 0;
  int cycle = displayTextWidth(text + "   ");
  if (cycle < 1) cycle = textWidth + 18;
  return (int)(((millis() - start) / 80UL) % (unsigned long)cycle);
}

static String statusSignature() {
  String sig;
  sig.reserve(160);
  sig += (int)mode;
  sig += '|';
  sig += WiFi.status();
  sig += '|';
  sig += bridgeConnected ? '1' : '0';
  sig += '|';
  sig += deviceWs.count();
  sig += '|';
  sig += pairingToken;
  sig += '|';
  sig += apName;
  sig += '|';
  sig += lastError;
  sig += '|';
  sig += wifiSsid;
  return sig;
}

static void drawHeaderRegion() {
#if defined(PIXELPOD_DISPLAY_ST7735)
  display.fillRect(0, 0, PIXELPOD_DISPLAY_WIDTH, PIXELPOD_HEADER_H, POD_COLOR_OFF);
#else
  display.fillRect(0, 0, PIXELPOD_DISPLAY_WIDTH, 14, POD_COLOR_OFF);
#endif
  display.setFont(NULL);
  display.setCursor(4, 2);
#if defined(PIXELPOD_DISPLAY_ST7735)
  display.print("Pixel Pod");
#else
  display.print("POD");
#endif
  drawStatusIcons(PIXELPOD_DISPLAY_WIDTH - 4, 2, uiCache.wifiOn, uiCache.wifiConnecting,
                  uiCache.bridgeOn, uiCache.bridgeConnecting, uiCache.studioOn, false);
}

static void drawScreen(bool force) {
  if (!displayOk) return;
  unsigned long now = millis();
  bool wifiOn = WiFi.status() == WL_CONNECTED;
  bool wifiConnecting = !wifiOn && (mode == PodMode::SETUP || mode == PodMode::CONNECTING_WIFI);
  bool bridgeConnecting = !bridgeConnected && wifiOn && mode == PodMode::READY;
  bool studioOn = deviceWs.count() > 0;
  bool nowPlaying = mode == PodMode::READY && playback.hasTrack && (now - bootMillis) >= 15000;
  bool overlayActive = volumeOverlayShown && now < volumeOverlayUntil;
  bool headerBlink = (wifiConnecting || bridgeConnecting) && ((now / 500UL) % 2 == 0);

  display.setTextWrap(false);
  display.setTextColor(POD_COLOR_ON);
  display.setTextSize(1);

  if (nowPlaying != uiCache.nowPlayingLayout) {
    uiCache.nowPlayingLayout = nowPlaying;
    uiCache.statusSignature = "";
    uiCache.title = "";
    uiCache.artist = "";
    uiCache.titleOffset = -1;
    uiCache.artistOffset = -1;
    uiCache.titleMarqueeStart = now;
    uiCache.artistMarqueeStart = now;
    uiCache.artUrl = "";
    uiCache.artValid = false;
    uiCache.positionSeconds = -1;
    uiCache.durationSeconds = -1;
    uiCache.progressPercent = -1;
    uiCache.overlayVolume = -1;
    clearPodDisplay();
    force = true;
  }

  stateLock();
  uint8_t dirty = force ? UI_DIRTY_ALL : uiCache.dirty;
  uiCache.dirty = 0;
  stateUnlock();

  if (wifiOn != uiCache.wifiOn || wifiConnecting != uiCache.wifiConnecting ||
      bridgeConnected != uiCache.bridgeOn || bridgeConnecting != uiCache.bridgeConnecting ||
      studioOn != uiCache.studioOn || headerBlink != uiCache.headerBlink) {
    dirty |= UI_DIRTY_HEADER;
  }
  uiCache.wifiOn = wifiOn;
  uiCache.wifiConnecting = wifiConnecting;
  uiCache.bridgeOn = bridgeConnected;
  uiCache.bridgeConnecting = bridgeConnecting;
  uiCache.studioOn = studioOn;
  uiCache.headerBlink = headerBlink;

  if (overlayActive != uiCache.overlayShown) {
    dirty |= UI_DIRTY_OVERLAY | UI_DIRTY_TIME | UI_DIRTY_PROGRESS;
  }
  uiCache.overlayShown = overlayActive;
  if (overlayActive && playback.volume != uiCache.overlayVolume) {
    dirty |= UI_DIRTY_OVERLAY;
  }
  uiCache.overlayVolume = overlayActive ? playback.volume : -1;

  if (!nowPlaying) {
    String sig = statusSignature();
    bool sigChanged = sig != uiCache.statusSignature;
    bool full = force || sigChanged;
    if (full) {
      uiCache.statusSignature = sig;
      clearPodDisplay();
      drawHeaderRegion();
      display.setFont(NULL);
      display.setCursor(4, 16);
      display.print(displayClipped(modeName(), (PIXELPOD_DISPLAY_WIDTH - 8) / 6));
#if defined(PIXELPOD_DISPLAY_ST7735)
      drawStatusBlock(4, 30, (PIXELPOD_DISPLAY_WIDTH - 8) / 6, 12);
#else
      drawStatusBlock(2, 30, (PIXELPOD_DISPLAY_WIDTH - 4) / 6, 14);
#endif
      presentPodDisplay();
    } else if (dirty & UI_DIRTY_HEADER) {
      drawHeaderRegion();
      presentPodDisplay();
    }
    return;
  }

#if defined(PIXELPOD_DISPLAY_ST7735)
  if (dirty & UI_DIRTY_HEADER) drawHeaderRegion();

  if ((dirty & UI_DIRTY_ART) || (artworkHasImage != uiCache.artValid) ||
      (artworkLoadedUrl != uiCache.artUrl)) {
    uiCache.artValid = artworkHasImage;
    uiCache.artUrl = artworkLoadedUrl;
    if (artworkHasImage) {
      if (xSemaphoreTake(artworkMutex, pdMS_TO_TICKS(50)) == pdTRUE) {
        display.drawRGBBitmap(PIXELPOD_ART_X, PIXELPOD_ART_Y, artworkPixels, PIXELPOD_ART_SIZE, PIXELPOD_ART_SIZE);
        xSemaphoreGive(artworkMutex);
      }
    } else {
      display.fillRect(PIXELPOD_ART_X, PIXELPOD_ART_Y, PIXELPOD_ART_SIZE, PIXELPOD_ART_SIZE, POD_COLOR_OFF);
      display.drawRect(PIXELPOD_ART_X, PIXELPOD_ART_Y, PIXELPOD_ART_SIZE, PIXELPOD_ART_SIZE, POD_COLOR_MUTED);
      String label = "NO ART";
      display.setFont(NULL);
      display.setCursor(PIXELPOD_ART_X + (PIXELPOD_ART_SIZE - displayTextWidth(label)) / 2,
                        PIXELPOD_ART_Y + PIXELPOD_ART_SIZE / 2 - 3);
      display.print(label);
    }
  }

  display.setFont(NULL);
  bool titleChanged = force || (dirty & UI_DIRTY_TITLE) || (playback.title != uiCache.title);
  if (titleChanged) uiCache.titleMarqueeStart = millis();
  int titleOffset = marqueeOffset(playback.title, 120, uiCache.titleMarqueeStart);
  if (titleChanged || titleOffset != uiCache.titleOffset) {
    uiCache.titleOffset = titleOffset;
    uiCache.title = playback.title;
    display.fillRect(0, PIXELPOD_TITLE_Y, PIXELPOD_DISPLAY_WIDTH, PIXELPOD_TITLE_H, POD_COLOR_OFF);
    display.setFont(NULL);
    drawScrollingText(playback.title, 4, PIXELPOD_TITLE_TEXT_Y, 120, uiCache.titleMarqueeStart);
  }

  display.setFont(&TomThumb);
  bool artistChanged = force || (dirty & UI_DIRTY_ARTIST) || (playback.artist != uiCache.artist);
  if (artistChanged) uiCache.artistMarqueeStart = millis();
  int artistOffset = marqueeOffset(playback.artist, 120, uiCache.artistMarqueeStart);
  if (artistChanged || artistOffset != uiCache.artistOffset) {
    uiCache.artistOffset = artistOffset;
    uiCache.artist = playback.artist;
    display.fillRect(0, PIXELPOD_ARTIST_Y, PIXELPOD_DISPLAY_WIDTH, PIXELPOD_ARTIST_H, POD_COLOR_OFF);
    display.setFont(&TomThumb);
    drawScrollingText(playback.artist, 4, PIXELPOD_ARTIST_TEXT_Y, 120, uiCache.artistMarqueeStart);
  }
  display.setFont(NULL);

  int progressPercent = playback.durationSeconds > 0 ? playback.positionSeconds * 100 / playback.durationSeconds : 0;
  if (overlayActive) {
    if (dirty & (UI_DIRTY_OVERLAY | UI_DIRTY_TIME | UI_DIRTY_PROGRESS)) {
      display.fillRect(0, PIXELPOD_FOOTER_Y, PIXELPOD_DISPLAY_WIDTH, PIXELPOD_FOOTER_H, POD_COLOR_OFF);
      drawVolumeOverlay();
    }
  } else if ((dirty & (UI_DIRTY_TIME | UI_DIRTY_PROGRESS)) ||
             playback.positionSeconds != uiCache.positionSeconds ||
             playback.durationSeconds != uiCache.durationSeconds ||
             progressPercent != uiCache.progressPercent) {
    uiCache.positionSeconds = playback.positionSeconds;
    uiCache.durationSeconds = playback.durationSeconds;
    uiCache.progressPercent = progressPercent;
    display.fillRect(0, PIXELPOD_FOOTER_Y, PIXELPOD_DISPLAY_WIDTH, PIXELPOD_FOOTER_H, POD_COLOR_OFF);
    display.setFont(NULL);
    display.setCursor(4, PIXELPOD_FOOTER_TIME_Y);
    display.print(formatTimeLocal(playback.positionSeconds));
    drawRightText(formatTimeLocal(playback.durationSeconds), 124, PIXELPOD_FOOTER_TIME_Y);
    drawBar(4, PIXELPOD_FOOTER_BAR_Y, 120, 2, progressPercent);
  }
#else
  if (dirty & UI_DIRTY_HEADER) drawHeaderRegion();
  if (dirty) {
    clearPodDisplay();
    display.fillRect(12, 16, 40, 40, POD_COLOR_OFF);
    display.drawRect(12, 16, 40, 40, POD_COLOR_MUTED);
    display.setFont(NULL);
    display.setCursor(22, 32);
    display.print("ART");
    drawScrollingText(playback.title, 2, 63, 60, uiCache.titleMarqueeStart);
    display.setFont(&TomThumb);
    drawScrollingText(playback.artist, 2, 84, 48, uiCache.artistMarqueeStart);
    display.setFont(NULL);
    display.setCursor(2, 96);
    display.print(formatTimeLocal(playback.positionSeconds));
    drawRightText(formatTimeLocal(playback.durationSeconds), 62, 96);
    drawBar(2, 116, 60, 2, playback.durationSeconds > 0 ? playback.positionSeconds * 100 / playback.durationSeconds : 0);
    if (overlayActive) drawVolumeOverlay();
  }
#endif
  presentPodDisplay();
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

static void handleCaptivePortalRequest(AsyncWebServerRequest *request) {
  if (mode == PodMode::SETUP) {
    request->send(200, "text/html", setupPage());
    return;
  }
  request->redirect("/studio/");
}

static void handleSaveRequest(AsyncWebServerRequest *request) {
  if (mode != PodMode::SETUP) {
    request->send(403, "text/plain", "Setup mode required");
    return;
  }
  if (!isSameOriginRequest(request, true)) {
    request->send(403, "text/plain", "Origin not allowed");
    return;
  }
  String contentType = request->header("Content-Type");
  contentType.toLowerCase();
  if (!contentType.startsWith("application/x-www-form-urlencoded")) {
    request->send(415, "text/plain", "Unsupported content type");
    return;
  }
  String ssid = request->arg("ssid");
  String pass = request->arg("pass");
  ssid.trim();
  if (ssid.isEmpty() || ssid.length() > 32 || pass.length() > 63) {
    request->send(400, "text/plain", "Invalid credentials");
    return;
  }
  stateLock();
  saveWifi(ssid, pass);
  wifiSsid = ssid;
  wifiPass = pass;
  stateUnlock();
  String page = "<html><body style='font-family:-apple-system,Helvetica,Arial,sans-serif;padding:24px'>"
    "<h2>Saved.</h2><p>Pixel Pod is restarting and will connect to <b>" + htmlEscape(ssid) + "</b>. "
    "Reconnect this device to that Wi-Fi, then open <code>http://pixelpod.local/studio/</code>.</p></body></html>";
  request->send(200, "text/html", page);
  restartRequestedAt = millis() + 800;
}

static void handleCommandBody(AsyncWebServerRequest *request, uint8_t *data, size_t len, size_t index, size_t total) {
  static String body;
  static size_t bodyTotal = 0;
  if (index == 0) {
    body = "";
    bodyTotal = total;
    body.reserve(min<size_t>(total + 1, 1025));
  }
  if (total > 1024 || bodyTotal != total || body.length() + len > 1024) {
    body = "";
    bodyTotal = 0;
    if (index + len >= total) sendJson(request, 413, "{\"status\":\"REJECTED\",\"errorCode\":\"PAYLOAD_TOO_LARGE\"}");
    return;
  }
  for (size_t i = 0; i < len; i += 1) body.concat((char)data[i]);
  if (index + len < total) return;
  bodyTotal = 0;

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
  if ((doc["protocolVersion"] | 0) != 1) {
    sendJson(request, 400, "{\"status\":\"REJECTED\",\"errorCode\":\"UNSUPPORTED_PROTOCOL\"}");
    return;
  }
  String action = doc["action"] | "";
  String requestId = doc["requestId"] | "";
  String commandId = doc["commandId"] | requestId;
  String source = doc["source"] | "api";
  stateLock();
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
  stateUnlock();
  sendJson(request, 200, out);
}

static void startSetupPortal() {
  mode = PodMode::SETUP;
  WiFi.mode(WIFI_AP);
  delay(100);
  IPAddress apIp(192, 168, 4, 1);
  IPAddress gateway(192, 168, 4, 1);
  IPAddress subnet(255, 255, 255, 0);
  WiFi.softAPConfig(apIp, gateway, subnet);
  uint32_t id = (uint32_t)(ESP.getEfuseMac() & 0xFFFF);
  apName = String(AP_PREFIX) + String(id, HEX);
  apName.toUpperCase();
  WiFi.softAP(apName.c_str());
  dns.setErrorReplyCode(DNSReplyCode::NoError);
  dns.start(53, "*", apIp);
  Serial.println("Setup mode");
  Serial.print("Wi-Fi: ");
  Serial.println(apName);
  Serial.print("Setup page: http://");
  Serial.println(WiFi.softAPIP().toString());
#if PIXELPOD_DEBUG_SERIAL
  Serial.print("Pairing token: ");
  Serial.println(pairingToken);
#endif
  drawScreen();
}

static void ensureMdns() {
  if (!MDNS.begin(MDNS_NAME)) return;
  MDNS.addService("http", "tcp", HTTP_PORT);
}

static void startServices() {
  configTime(0, 0, "pool.ntp.org", "time.nist.gov");
  ensureMdns();
  if (!servicesStarted) {
    servicesStarted = true;
    Serial.println("[WIFI] services ready");
  }
  Serial.print("[WIFI] connected ip=");
  Serial.println(WiFi.localIP().toString());
  Serial.print("[WIFI] studio http://");
  Serial.print(MDNS_NAME);
  Serial.println(".local/studio/");
  Serial.print("[BRIDGE] waiting ws://");
  Serial.print(MDNS_NAME);
  Serial.println(BRIDGE_WS_PATH);
}

static void beginWifiConnect(const char* reason) {
  if (wifiSsid.isEmpty()) return;
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  WiFi.setAutoReconnect(true);
  WiFi.persistent(false);
  Serial.printf("[WIFI] connecting (%s) ssid=%s\n", reason ? reason : "boot", wifiSsid.c_str());
  WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());
  lastWifiAttempt = millis();
  const unsigned long backoff = min<unsigned long>(30000UL, 2000UL * (1UL << min<uint8_t>(wifiRetryCount, 4)));
  nextWifiRetryAt = millis() + backoff;
  if (wifiRetryCount < 10) wifiRetryCount += 1;
  mode = PodMode::CONNECTING_WIFI;
  markUiDirty();
}

static void applyVolumeStep(int delta) {
  if (delta == 0) return;
  playback.volume = clampVolume(playback.volume + delta);
  volumeOverlayUntil = millis() + 1200;
  volumeOverlayShown = true;
  markUiRegionDirty(UI_DIRTY_OVERLAY | UI_DIRTY_TIME | UI_DIRTY_PROGRESS);
}

static const uint8_t BUTTON_PINS[5] = {
  PIN_BTN_PREV, PIN_BTN_PLAY, PIN_BTN_NEXT, PIN_BTN_VOL_DOWN, PIN_BTN_VOL_UP
};
static const char* BUTTON_NAMES[5] = { "PREV", "PLAY", "NEXT", "VOL-", "VOL+" };
static const char* BUTTON_ACTIONS[5] = {
  "PREVIOUS", "TOGGLE_PLAY", "NEXT", "VOLUME_DOWN", "VOLUME_UP"
};

static void IRAM_ATTR buttonIsr(void *arg) {
  uint8_t idx = (uint8_t)(uintptr_t)arg;
  if (idx < 5) {
    portENTER_CRITICAL_ISR(&buttonMux);
    pendingButtons |= (uint8_t)(1U << idx);
    portEXIT_CRITICAL_ISR(&buttonMux);
  }
}

static void handleButtons() {
  static unsigned long holdStart = 0;
  static uint8_t lastLevel = 0x1F;
  static unsigned long lastButtonAt[5] = {0, 0, 0, 0, 0};
  uint8_t pending = 0;
  portENTER_CRITICAL(&buttonMux);
  pending = pendingButtons;
  pendingButtons = 0;
  portEXIT_CRITICAL(&buttonMux);
  if (pending) {
    for (uint8_t i = 0; i < 5; i += 1) {
      if (!(pending & (1U << i))) continue;
      if (digitalRead(BUTTON_PINS[i]) != LOW) continue;
      if (millis() - lastButtonAt[i] < 250) continue;
      lastButtonAt[i] = millis();
      Serial.printf("[BTN] %s\n", BUTTON_NAMES[i]);
      if (i == 3) applyVolumeStep(-5);
      else if (i == 4) applyVolumeStep(5);
      forwardCommand(BUTTON_ACTIONS[i], "button", "");
      uint8_t levelNow = 0;
      for (uint8_t j = 0; j < 5; j += 1) if (digitalRead(BUTTON_PINS[j]) == HIGH) levelNow |= (uint8_t)(1U << j);
      lastLevel = levelNow;
      return;
    }
  }

  uint8_t level = 0;
  for (uint8_t i = 0; i < 5; i += 1) {
    if (digitalRead(BUTTON_PINS[i]) == HIGH) level |= (1U << i);
  }
  if (level != lastLevel) {
    for (uint8_t i = 0; i < 5; i += 1) {
      uint8_t mask = (uint8_t)(1U << i);
      if (((level ^ lastLevel) & mask) && ((level & mask) == 0) && millis() - lastButtonAt[i] >= 250) {
        lastButtonAt[i] = millis();
        Serial.printf("[BTN] %s edge\n", BUTTON_NAMES[i]);
        if (i == 3) applyVolumeStep(-5);
        else if (i == 4) applyVolumeStep(5);
        forwardCommand(BUTTON_ACTIONS[i], "button", "");
        lastLevel = level;
        return;
      }
    }
    lastLevel = level;
  }

  if (digitalRead(PIN_BTN_PREV) == LOW && digitalRead(PIN_BTN_NEXT) == LOW) {
    if (holdStart == 0) holdStart = millis();
    if (millis() - holdStart > 8000) {
      if (displayOk) {
        clearPodDisplay();
        display.setTextSize(1);
        display.setTextColor(POD_COLOR_ON);
        display.setCursor(4, 16);
        display.print(displayClipped("Resetting Wi-Fi...", (PIXELPOD_DISPLAY_WIDTH - 8) / 6));
        presentPodDisplay();
      }
      clearWifi();
      delay(500);
      ESP.restart();
    }
  } else {
    holdStart = 0;
  }
}

void setup() {
  stateMutex = xSemaphoreCreateRecursiveMutex();
  bootMillis = millis();
  Serial.begin(115200);
  delay(200);
  Serial.printf("BOOT reset=%d heap=%u\n", (int)esp_reset_reason(), (unsigned)ESP.getFreeHeap());
  for (uint8_t i = 0; i < 5; i += 1) {
    pinMode(BUTTON_PINS[i], INPUT_PULLUP);
  }
  Serial.printf("BTN idle: %s=%d %s=%d %s=%d %s=%d %s=%d\n",
                BUTTON_NAMES[0], digitalRead(BUTTON_PINS[0]),
                BUTTON_NAMES[1], digitalRead(BUTTON_PINS[1]),
                BUTTON_NAMES[2], digitalRead(BUTTON_PINS[2]),
                BUTTON_NAMES[3], digitalRead(BUTTON_PINS[3]),
                BUTTON_NAMES[4], digitalRead(BUTTON_PINS[4]));
  for (uint8_t i = 0; i < 5; i += 1) {
    attachInterruptArg(digitalPinToInterrupt(BUTTON_PINS[i]), buttonIsr, (void*)(uintptr_t)i, FALLING);
  }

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
      markUiRegionDirty(UI_DIRTY_HEADER);
    } else if (type == WS_EVT_DISCONNECT) {
      markUiRegionDirty(UI_DIRTY_HEADER);
    } else if (type == WS_EVT_DATA) {
      AwsFrameInfo *info = (AwsFrameInfo*)arg;
      if (!info->final || info->index != 0 || info->opcode != WS_TEXT) return;
      if (info->len > 2048 || len > 2048) return;
      String text;
      text.reserve(len);
      for (size_t i = 0; i < len; i += 1) text.concat((char)data[i]);
      stateLock();
      uint8_t next = (deviceTextHead + 1) % TEXT_QUEUE_SIZE;
      if (next != deviceTextTail) {
        deviceTextQueue[deviceTextHead].clientId = client->id();
        deviceTextQueue[deviceTextHead].text = text;
        deviceTextHead = next;
      }
      stateUnlock();
    }
  });

  bridgeWs.handleHandshake([](AsyncWebServerRequest *request) {
    return isAllowedBridgeOrigin(requestOrigin(request));
  });
  bridgeWs.onEvent([](AsyncWebSocket *ws, AsyncWebSocketClient *client, AwsEventType type, void *arg, uint8_t *data, size_t len) {
    if (type == WS_EVT_CONNECT) {
      Serial.printf("[BRIDGE] ws connect client=%u\n", (unsigned)client->id());
    } else if (type == WS_EVT_DISCONNECT) {
      Serial.printf("[BRIDGE] ws disconnect client=%u\n", (unsigned)client->id());
      pendingBridgeDisconnectId = client->id();
      pendingBridgeCleanup = true;
    } else if (type == WS_EVT_DATA) {
      AwsFrameInfo *info = (AwsFrameInfo*)arg;
      if (!info->final || info->index != 0 || info->opcode != WS_TEXT) return;
      if (info->len > 4096 || len > 4096) return;
      String text;
      text.reserve(len);
      for (size_t i = 0; i < len; i += 1) text.concat((char)data[i]);
      stateLock();
      uint8_t next = (bridgeTextHead + 1) % TEXT_QUEUE_SIZE;
      if (next != bridgeTextTail) {
        bridgeTextQueue[bridgeTextHead].clientId = client->id();
        bridgeTextQueue[bridgeTextHead].text = text;
        bridgeTextHead = next;
      }
      stateUnlock();
    } else if (type == WS_EVT_ERROR) {
      Serial.printf("[BRIDGE] ws error client=%u\n", (unsigned)client->id());
    }
  });

  server.on("/", HTTP_GET, handleRootRequest);
  server.on("/generate_204", HTTP_GET, handleCaptivePortalRequest);
  server.on("/gen_204", HTTP_GET, handleCaptivePortalRequest);
  server.on("/hotspot-detect.html", HTTP_GET, handleCaptivePortalRequest);
  server.on("/canonical.html", HTTP_GET, handleCaptivePortalRequest);
  server.on("/connecttest.txt", HTTP_GET, handleCaptivePortalRequest);
  server.on("/redirect", HTTP_GET, handleCaptivePortalRequest);
  server.on("/fwlink", HTTP_GET, handleCaptivePortalRequest);
  server.on("/save", HTTP_POST, handleSaveRequest);
  server.on(STATUS_PATH, HTTP_GET, [](AsyncWebServerRequest *request) {
    stateLock();
    String out = buildStatusJson();
    stateUnlock();
    sendJson(request, 200, out);
  });
  server.on(NOW_PLAYING_PATH, HTTP_GET, [](AsyncWebServerRequest *request) {
    stateLock();
    JsonDocument doc;
    fillPlaybackJson(doc.to<JsonObject>());
    String out;
    serializeJson(doc, out);
    stateUnlock();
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

  WiFi.persistent(false);
  WiFi.setAutoReconnect(true);
  WiFi.onEvent([](WiFiEvent_t event, WiFiEventInfo_t info) {
    if (event == ARDUINO_EVENT_WIFI_STA_GOT_IP) {
      wifiWasConnected = true;
      wifiRetryCount = 0;
      wifiStateDirty = true;
      Serial.printf("[WIFI] got ip %s\n", WiFi.localIP().toString().c_str());
    } else if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) {
      Serial.printf("[WIFI] disconnected reason=%d\n", (int)info.wifi_sta_disconnected.reason);
      wifiWasConnected = false;
      wifiStateDirty = true;
    }
  });
  if (wifiSsid.isEmpty()) {
    startSetupPortal();
  } else {
    beginWifiConnect("boot");
  }
  server.begin();
  Serial.println("[SYS] http/ws started");
}

void loop() {
  if (deviceTextHead != deviceTextTail || bridgeTextHead != bridgeTextTail) {
    TextEvent deviceEvent;
    TextEvent bridgeEvent;
    bool haveDevice = false;
    bool haveBridge = false;
    stateLock();
    if (deviceTextHead != deviceTextTail) {
      deviceEvent = deviceTextQueue[deviceTextTail];
      deviceTextTail = (deviceTextTail + 1) % TEXT_QUEUE_SIZE;
      haveDevice = !deviceEvent.text.isEmpty();
    }
    if (bridgeTextHead != bridgeTextTail) {
      bridgeEvent = bridgeTextQueue[bridgeTextTail];
      bridgeTextTail = (bridgeTextTail + 1) % TEXT_QUEUE_SIZE;
      haveBridge = !bridgeEvent.text.isEmpty();
    }
    stateUnlock();
    if (haveDevice) {
      AsyncWebSocketClient *client = deviceWs.client(deviceEvent.clientId);
      if (client && client->status() == WS_CONNECTED) handleDeviceData(client, deviceEvent.text);
    }
    if (haveBridge) {
      AsyncWebSocketClient *client = bridgeWs.client(bridgeEvent.clientId);
      if (client && client->status() == WS_CONNECTED) handleBridgeData(client, bridgeEvent.text);
    }
  }
  if (restartRequestedAt && millis() >= restartRequestedAt) {
    dns.stop();
    WiFi.softAPdisconnect(true);
    WiFi.mode(WIFI_STA);
    ESP.restart();
  }
  if (mode == PodMode::SETUP) {
    dns.processNextRequest();
    handleButtons();
  } else {
    const bool wifiConnected = (WiFi.status() == WL_CONNECTED);
    if (wifiStateDirty) {
      wifiStateDirty = false;
      markUiDirty();
    }

    if (wifiConnected) {
      if (mode != PodMode::READY) {
        mode = PodMode::READY;
        lastError = "";
        startServices();
        Serial.println("[BRIDGE] waiting for extension");
        markUiDirty();
      }
      deviceWs.cleanupClients();
      bridgeWs.cleanupClients();

      if (pendingBridgeCleanup) {
        uint32_t disconnectedId = pendingBridgeDisconnectId;
        pendingBridgeDisconnectId = 0;
        pendingBridgeCleanup = false;
        if (bridgeConnected && disconnectedId == bridgeClientId) {
          resetBridgeSession("disconnect", true);
        }
      }
      if (pendingBridgePong && bridgeConnected) {
        pendingBridgePong = false;
        bridgeLastSeen = millis();
      }

      if (bridgeConnected && bridgeClientId != 0) {
        AsyncWebSocketClient *bridgeClient = bridgeWs.client(bridgeClientId);
        if (!bridgeClient || bridgeClient->status() != WS_CONNECTED) {
          resetBridgeSession("client-gone", true);
        } else if (millis() - bridgeLastSeen > STALE_MS) {
          resetBridgeSession("heartbeat-timeout", true);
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
          Serial.printf("[CMD] timeout %s\n", commandSlots[i].commandId.c_str());
          broadcastCommandAck(commandSlots[i]);
        }
      }

      handleButtons();
    } else {
      if (mode == PodMode::READY || bridgeConnected) {
        resetBridgeSession("wifi-lost", true);
        mode = PodMode::CONNECTING_WIFI;
        lastError = "Retrying Wi-Fi";
        markUiDirty();
      }
      if (mode != PodMode::CONNECTING_WIFI) mode = PodMode::CONNECTING_WIFI;
      if ((long)(millis() - nextWifiRetryAt) >= 0) {
        beginWifiConnect("retry");
      }
      handleButtons();
    }
  }

  if (volumeOverlayShown && millis() >= volumeOverlayUntil) {
    volumeOverlayShown = false;
    markUiRegionDirty(UI_DIRTY_OVERLAY | UI_DIRTY_TIME | UI_DIRTY_PROGRESS);
  }

  if (uiCache.dirty || millis() - lastUi > UI_TICK_MS) {
    lastUi = millis();
    drawScreen(false);
  }

#if defined(PIXELPOD_DISPLAY_ST7735) && PIXELPOD_ENABLE_ARTWORK_FETCH
  static unsigned long lastArtworkPoll = 0;
  if (mode == PodMode::READY && WiFi.status() == WL_CONNECTED && millis() - lastArtworkPoll > 1500) {
    lastArtworkPoll = millis();
    refreshArtwork();
  }
#endif
  if (ackHead != ackTail && wsBroadcastSafe()) {
    stateLock();
    CommandRecord record = ackQueue[ackTail];
    ackTail = (ackTail + 1) % ACK_QUEUE_SIZE;
    stateUnlock();
    broadcastCommandAck(record);
  }
  if (deviceStatePending && wsBroadcastSafe()) {
    stateLock();
    String state = pendingDeviceState;
    deviceStatePending = false;
    stateUnlock();
    broadcastDeviceState(state);
  }
  if (statePublishPending && wsBroadcastSafe()) {
    statePublishPending = false;
    publishCurrentState();
  }
}
