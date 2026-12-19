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
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <RotaryEncoder.h>

#include "config.h"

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
static Adafruit_SSD1306 display(OLED_WIDTH, OLED_HEIGHT, &Wire, -1);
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
static bool servicesStarted = false;
static String lastError;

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

static void drawScreen() {
  if (!displayOk) return;
  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);
  display.setTextSize(1);
  display.setCursor(0, 0);
  display.print("Pixel Pod");
  display.setCursor(92, 0);
  display.print(bridgeConnected ? "WS" : "--");

  display.setCursor(0, 12);
  display.print(modeName());
  if (mode == PodMode::SETUP) {
    display.setCursor(0, 24);
    display.print("Wi-Fi: " + apName.substring(0, 14));
    display.setCursor(0, 36);
    display.print(pairingToken.substring(0, 16));
    display.setCursor(0, 48);
    display.print(pairingToken.substring(16, 32));
  } else if (mode == PodMode::CONNECTING_WIFI) {
    display.setCursor(0, 26);
    display.print(wifiSsid.substring(0, 21));
    display.setCursor(0, 40);
    display.print("Connecting...");
  } else if (mode == PodMode::WIFI_ERROR) {
    display.setCursor(0, 24);
    display.print("Could not connect");
    display.setCursor(0, 36);
    display.print("Hold setup / reboot");
    display.setCursor(0, 50);
    display.print(lastError.substring(0, 21));
  } else if (!playback.hasTrack || (millis() - bootMillis) < 15000) {
    display.setCursor(0, 24);
    display.print("Pairing code");
    display.setCursor(0, 35);
    display.print(pairingToken.substring(0, 16));
    display.setCursor(0, 45);
    display.print(pairingToken.substring(16, 32));
    display.setCursor(0, 56);
    display.print(bridgeConnected ? "Bridge connected" : "Waiting for bridge");
  } else {
    display.setCursor(0, 24);
    display.print(playback.title.substring(0, 21));
    display.setCursor(0, 36);
    display.print(playback.artist.substring(0, 21));
    display.setCursor(0, 50);
    display.print(playback.playbackState == "PLAYING" ? "Playing " : "Paused  ");
    display.print("Vol ");
    display.print(playback.volume);
    display.print("%");
  }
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
        display.setCursor(0, 0);
        display.setTextSize(1);
        display.setTextColor(SSD1306_WHITE);
        display.println("Resetting Wi-Fi...");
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
  displayOk = display.begin(SSD1306_SWITCHCAPVCC, OLED_ADDR);
  if (displayOk) {
    display.clearDisplay();
    display.setTextSize(1);
    display.setTextColor(SSD1306_WHITE);
    display.setCursor(0, 0);
    display.println("Pixel Pod");
    display.println("Booting...");
    display.display();
  }

  LittleFS.begin(true);
  loadConfig();

  deviceWs.handleHandshake([](AsyncWebServerRequest *request) {
    return isSameOriginRequest(request, true);
  });
  deviceWs.onEvent([](AsyncWebSocket *ws, AsyncWebSocketClient *client, AwsEventType type, void *arg, uint8_t *data, size_t len) {
    if (type == WS_EVT_DISCONNECT) {
      deviceLastSeen = millis();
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

  if (millis() - lastUi > UI_TICK_MS) {
    lastUi = millis();
    static unsigned long lastDraw = 0;
    if (millis() - lastDraw > 1000) {
      lastDraw = millis();
      drawScreen();
    }
  }
}
