#include <Arduino.h>
#include <WiFi.h>
#include <WebServer.h>
#include <DNSServer.h>
#include <ESPmDNS.h>
#include <Preferences.h>
#include <ArduinoJson.h>
#include <WebSocketsServer.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <RotaryEncoder.h>

#include "config.h"

enum class PodMode { BOOT, SETUP, CONNECTING_WIFI, READY, WIFI_ERROR };

struct PlaybackState {
  String title = "Waiting for YouTube Music";
  String artist = "Open YouTube Music and play a song";
  String playback = "PAUSED";
  int volume = 50;
  int positionSeconds = 0;
  int durationSeconds = 0;
  bool hasTrack = false;
};

static Preferences prefs;
static WebServer web(80);      // setup portal only
static DNSServer dns;
static WebSocketsServer ws(WS_PORT); // Pixel Pod bridge (active in READY mode)
static Adafruit_SSD1306 display(OLED_WIDTH, OLED_HEIGHT, &Wire, -1);
static RotaryEncoder encoder(PIN_ENC_A, PIN_ENC_B, RotaryEncoder::LatchMode::FOUR3);

static PodMode mode = PodMode::BOOT;
static String wifiSsid;
static String wifiPass;
static String deviceId;
static String apName;
static PlaybackState playback;
static bool bridgeConnected = false;
static uint8_t bridgeClient = 255;
static unsigned long lastUi = 0;
static unsigned long lastWifiAttempt = 0;
static unsigned long lastStatePush = 0;
static long lastEncoderPos = 0;
static int pendingVolumeDelta = 0;
static unsigned long lastVolumeSend = 0;
static bool displayOk = false;
static String lastError;

static String makeDeviceId() {
  uint64_t mac = ESP.getEfuseMac();
  char buf[32];
  snprintf(buf, sizeof(buf), "pixelpod-%04X", (uint16_t)(mac & 0xFFFF));
  return String(buf);
}

static String htmlEscape(const String &in) {
  String out = in;
  out.replace("&", "&amp;"); out.replace("<", "&lt;"); out.replace(">", "&gt;"); out.replace("\"", "&quot;");
  return out;
}

static void saveWifi(const String &ssid, const String &pass) {
  prefs.begin(PREF_NS, false);
  prefs.putString(PREF_WIFI_SSID, ssid);
  prefs.putString(PREF_WIFI_PASS, pass);
  prefs.end();
}

static void loadWifi() {
  prefs.begin(PREF_NS, true);
  wifiSsid = prefs.getString(PREF_WIFI_SSID, "");
  wifiPass = prefs.getString(PREF_WIFI_PASS, "");
  deviceId = prefs.getString(PREF_DEVICE_ID, "");
  prefs.end();
  if (deviceId.isEmpty()) {
    deviceId = makeDeviceId();
    prefs.begin(PREF_NS, false);
    prefs.putString(PREF_DEVICE_ID, deviceId);
    prefs.end();
  }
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
    display.print("Wi-Fi:");
    display.setCursor(0, 34);
    display.print(apName.substring(0, 21));
    display.setCursor(0, 46);
    display.print("Open 192.168.4.1");
    display.setCursor(0, 56);
    display.print("Save home Wi-Fi");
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
  } else {
    display.setCursor(0, 24);
    String title = playback.title;
    if (title.length() > 21) title = title.substring(0, 21);
    display.print(title);
    display.setCursor(0, 36);
    String artist = playback.artist;
    if (artist.length() > 21) artist = artist.substring(0, 21);
    display.print(artist);
    display.setCursor(0, 50);
    display.print(playback.playback == "PLAYING" ? "Playing " : "Paused  ");
    display.print("Vol ");
    display.print(playback.volume);
    display.print("%");
  }
  display.display();
}

static void broadcastJson(const JsonDocument &doc) {
  String out;
  serializeJson(doc, out);
  ws.broadcastTXT(out);
}

static void sendStateUpdate() {
  JsonDocument doc;
  doc["type"] = "BRIDGE_STATE_ACK";
  doc["ok"] = true;
  broadcastJson(doc);
}

static void sendCommand(const char* action) {
  if (!bridgeConnected) return;
  JsonDocument doc;
  doc["protocolVersion"] = 1;
  doc["type"] = "BRIDGE_COMMAND";
  doc["deviceId"] = deviceId;
  doc["requestId"] = String("req-") + String(millis());
  doc["action"] = action;
  String out;
  serializeJson(doc, out);
  if (bridgeClient != 255) ws.sendTXT(bridgeClient, out);
  else ws.broadcastTXT(out);
}

static void applyVolumeDelta(int delta) {
  if (delta == 0) return;
  playback.volume = constrain(playback.volume + delta, 0, 100);
  pendingVolumeDelta += delta;
  lastVolumeSend = 0; // send soon
  drawScreen();
}

static void handlePlayPause() { sendCommand("TOGGLE_PLAY"); }
static void handleNext() { sendCommand("NEXT"); }
static void handlePrev() { sendCommand("PREVIOUS"); }

static void handleRoot() {
  String page = "<!doctype html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>"
    "<title>Pixel Pod Setup</title><style>body{font-family:-apple-system,Helvetica,Arial,sans-serif;background:#f5f5f7;color:#1d1d1f;margin:0;padding:24px}"
    ".card{max-width:520px;margin:0 auto;background:#fff;border:1px solid #e8e8ed;border-radius:18px;padding:24px}"
    "h1{margin:0 0 8px;font-size:28px}p{color:#6e6e73;line-height:1.5}label{display:block;margin:14px 0 6px;font-size:13px;font-weight:600}"
    "input,select{width:100%;padding:10px 12px;border:1px solid #d2d2d7;border-radius:10px;font-size:14px}"
    "button{margin-top:16px;padding:10px 14px;border:0;border-radius:10px;background:#0071e3;color:#fff;font-size:14px;font-weight:600;width:100%}"
    ".muted{font-size:12px;color:#6e6e73;margin-top:14px}</style></head><body><div class='card'>"
    "<p style='font-size:12px;color:#6e6e73;font-weight:600;text-transform:uppercase'>Pixel Pod</p>"
    "<h1>Connect to Wi-Fi</h1><p>Choose your home Wi-Fi. Pixel Pod saves it only on this device so it can reconnect automatically.</p>"
    "<form method='POST' action='/save'><label>Wi-Fi network</label><input name='ssid' maxlength='64' required value='" + htmlEscape(wifiSsid) + "' placeholder='Wi-Fi name'>"
    "<label>Password</label><input name='pass' type='password' maxlength='64' placeholder='Wi-Fi password'>"
    "<button type='submit'>Save and connect</button></form>"
    "<p class='muted'>After saving, reconnect your phone/computer to normal Wi-Fi. Pixel Pod will show Ready when connected.</p>"
    "</div></body></html>";
  web.send(200, "text/html", page);
}

static void handleSave() {
  String ssid = web.arg("ssid");
  String pass = web.arg("pass");
  ssid.trim();
  if (ssid.isEmpty()) { web.send(400, "text/plain", "SSID required"); return; }
  saveWifi(ssid, pass);
  wifiSsid = ssid;
  wifiPass = pass;
  web.send(200, "text/html", "<html><body style='font-family:-apple-system,Helvetica,Arial,sans-serif;padding:24px'><h2>Saved.</h2><p>Pixel Pod is restarting and will connect to your Wi-Fi. You can close this page and reconnect your device to normal Wi-Fi.</p></body></html>");
  delay(800);
  WiFi.softAPdisconnect(true);
  dns.stop();
  web.close();
  delay(300);
  ESP.restart();
}

static void startSetupPortal() {
  mode = PodMode::SETUP;
  WiFi.mode(WIFI_AP);
  uint32_t id = (uint32_t)(ESP.getEfuseMac() & 0xFFFF);
  apName = String(AP_PREFIX) + String(id, HEX);
  apName.toUpperCase();
  WiFi.softAP(apName.c_str());
  dns.start(53, "*", WiFi.softAPIP());
  web.on("/", HTTP_GET, handleRoot);
  web.on("/save", HTTP_POST, handleSave);
  web.onNotFound(handleRoot);
  web.begin();
  Serial.println("Setup mode");
  Serial.print("Wi-Fi: ");
  Serial.println(apName);
  Serial.print("Setup page: http://");
  Serial.println(WiFi.softAPIP().toString());
  drawScreen();
}

static void startMdnsAndWs() {
  Serial.print("Connected. IP: ");
  Serial.println(WiFi.localIP().toString());
  Serial.println("Bridge: ws://pixelpod.local/ws/bridge/youtube-music");
  if (MDNS.begin(MDNS_NAME)) {
    MDNS.addService("http", "tcp", WS_PORT); // WS endpoint on port 80
  }

  // WebSocket server only (no HTTP server in READY mode to avoid port conflict).
  ws.begin();
  ws.onEvent([](uint8_t num, WStype_t type, uint8_t * payload, size_t length) {
    if (type == WStype_CONNECTED) {
      bridgeConnected = true;
      bridgeClient = num;
      drawScreen();
    } else if (type == WStype_DISCONNECTED) {
      if (bridgeClient == num) { bridgeConnected = false; bridgeClient = 255; }
      for (uint8_t i = 0; i < WEBSOCKETS_SERVER_CLIENT_MAX; i++) {
        if (ws.clientIsConnected(i)) { bridgeConnected = true; bridgeClient = i; break; }
      }
      drawScreen();
    } else if (type == WStype_TEXT) {
      JsonDocument doc;
      DeserializationError err = deserializeJson(doc, payload, length);
      if (err) return;
      const char* t = doc["type"] | "";
      if (strcmp(t, "BRIDGE_STATE") == 0) {
        JsonObject p = doc["payload"].as<JsonObject>();
        if (!p.isNull()) {
          playback.title = String((const char*)(p["title"] | "Unknown title"));
          playback.artist = String((const char*)(p["artist"] | "Unknown artist"));
          playback.playback = String((const char*)(p["playbackState"] | "PAUSED"));
          playback.volume = constrain((int)(p["volume"] | playback.volume), 0, 100);
          playback.positionSeconds = (int)(p["positionSeconds"] | 0);
          playback.durationSeconds = (int)(p["durationSeconds"] | 0);
          playback.hasTrack = true;
          drawScreen();
        }
      } else if (strcmp(t, "BRIDGE_HELLO") == 0) {
        // extension connected
      } else if (strcmp(t, "BRIDGE_ACK") == 0) {
        // command ack (ok/error) available for future UI
      }
    }
  });
}

static void connectWifi() {
  mode = PodMode::CONNECTING_WIFI;
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());
  lastWifiAttempt = millis();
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

  // Factory reset: hold Prev + Next for 8 seconds.
  if (prev == LOW && next == LOW) {
    if (holdStart == 0) holdStart = now;
    if (now - holdStart > 8000) {
      if (displayOk) {
        display.clearDisplay(); display.setCursor(0,0); display.setTextSize(1); display.setTextColor(SSD1306_WHITE);
        display.println("Resetting Wi-Fi..."); display.display();
      }
      clearWifi();
      delay(500);
      ESP.restart();
    }
  } else {
    holdStart = 0;
  }

  if (now - lastDebounce < 40) { lastPrev = prev; lastPlay = play; lastNext = next; lastEnc = enc; return; }
  if (lastPrev == HIGH && prev == LOW) { handlePrev(); lastDebounce = now; }
  if (lastPlay == HIGH && play == LOW) { handlePlayPause(); lastDebounce = now; }
  if (lastNext == HIGH && next == LOW) { handleNext(); lastDebounce = now; }
  if (lastEnc == HIGH && enc == LOW) { handlePlayPause(); lastDebounce = now; }
  lastPrev = prev; lastPlay = play; lastNext = next; lastEnc = enc;
}

static void handleEncoder() {
  encoder.tick();
  long pos = encoder.getPosition();
  if (pos != lastEncoderPos) {
    long diff = pos - lastEncoderPos;
    lastEncoderPos = pos;
    // typical encoder emits 2/4 steps per detent; treat any movement as volume steps
    int steps = (int)diff;
    if (steps > 3) steps = 3;
    if (steps < -3) steps = -3;
    applyVolumeDelta(steps * 5);
  }
  if (pendingVolumeDelta != 0 && millis() - lastVolumeSend > 180) {
    // send absolute volume based on local state for determinism
    if (bridgeConnected) {
      JsonDocument doc;
      // We don't have a direct SET_VOLUME in the bridge protocol; emit steps as commands.
      // Convert pending delta to 10%-step commands.
      int delta = pendingVolumeDelta;
      pendingVolumeDelta = 0;
      while (delta >= 10) { sendCommand("VOLUME_UP"); delta -= 10; }
      while (delta <= -10) { sendCommand("VOLUME_DOWN"); delta += 10; }
      // leftover small delta: send one command in the right direction
      if (delta > 0) sendCommand("VOLUME_UP");
      if (delta < 0) sendCommand("VOLUME_DOWN");
    } else {
      pendingVolumeDelta = 0;
    }
    lastVolumeSend = millis();
  }
}

void setup() {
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

  loadWifi();
  if (wifiSsid.isEmpty()) {
    startSetupPortal();
  } else {
    connectWifi();
  }
}

void loop() {
  if (mode == PodMode::SETUP) {
    dns.processNextRequest();
    web.handleClient();
  } else {
    if (WiFi.status() == WL_CONNECTED) {
      static bool servicesStarted = false;
      if (mode != PodMode::READY) {
        mode = PodMode::READY;
        lastError = "";
        if (!servicesStarted) { startMdnsAndWs(); servicesStarted = true; }
        drawScreen();
      }
      ws.loop();
    } else {
      if (mode == PodMode::READY) {
        bridgeConnected = false;
        mode = PodMode::CONNECTING_WIFI;
        lastWifiAttempt = millis();
      }
      if (mode == PodMode::CONNECTING_WIFI && millis() - lastWifiAttempt > WIFI_CONNECT_TIMEOUT_MS) {
        lastError = "Retrying Wi-Fi";
        drawScreen();
        WiFi.disconnect();
        WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());
        lastWifiAttempt = millis();
      }
    }

    handleButtons();
    handleEncoder();
  }

  if (millis() - lastUi > UI_TICK_MS) {
    lastUi = millis();
    static unsigned long lastDraw = 0;
    if (millis() - lastDraw > 1000) { lastDraw = millis(); drawScreen(); }
  }
}
