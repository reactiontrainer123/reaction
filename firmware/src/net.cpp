#include "net.h"
#include "config.h"
#include "game.h"
#include "io.h"
#include "seq.h"
#include <WiFi.h>
#include <WebSocketsClient.h>
#include <ArduinoJson.h>
#include <time.h>

namespace {

WebSocketsClient ws;
NetConfig  cfg;
Identity   ident;

net::Link  state = net::LINK_OFF;
bool       wsUp   = false;
bool       authOk = false;
bool       isClaimed = false;
String     devName = "";

uint32_t lastHb      = 0;
uint32_t lastWifiTry = 0;
bool     wsStarted   = false;   // beginSSL-г давтан дуудахаас сэргийлнэ

// --- Нэг удаад нэг тайлан л дамжуулна ---
bool     awaitingAck   = false;
uint32_t ackSince      = 0;
String   inflightFile  = "";   // "" = шууд RAM-аас илгээсэн
String   inflightCopy  = "";   // ack ирэхгүй бол дараалалд хадгалахад
const uint32_t ACK_TIMEOUT_MS = 20000;

const char* STATE_NAMES[] = { "off", "wifi", "ws", "auth", "ready" };

String makeRid() {
  // Төхөөрөмж + цаг + random → давхардахгүй
  char buf[32];
  snprintf(buf, sizeof(buf), "%08lX%04lX",
           (unsigned long)time(nullptr), (unsigned long)(esp_random() & 0xFFFF));
  return String(buf);
}

// sendTXT(String&) нь const биш тул заагч + урт хэлбэрээр дуудна
void sendJson(const String& s) { ws.sendTXT(s.c_str(), s.length()); }

void sendHello() {
  JsonDocument d;
  d["t"]      = "hello";
  d["dev"]    = ident.id;
  d["key"]    = ident.key;
  d["fw"]     = "3.0.0";
  d["ip"]     = WiFi.localIP().toString();
  d["rssi"]   = WiFi.RSSI();
  d["queued"] = store::queueCount();
  d["btns"]   = BTN_COUNT;
  String out;
  serializeJson(d, out);
  sendJson(out);
}

void sendState() {
  if (!authOk) return;
  JsonDocument d;
  d["t"]   = "state";
  d["s"]   = game::stateName();
  d["i"]   = game::stepIndex();
  d["n"]   = game::stepCount();
  d["sid"] = game::sessionId();
  d["q"]   = store::queueCount();
  String out;
  serializeJson(d, out);
  sendJson(out);
}

void onProgress(uint16_t idx, uint16_t total, uint16_t mask, bool lights) {
  if (!authOk || !wsUp) return;        // офлайн үед дуугүй үргэлжилнэ
  JsonDocument d;
  d["t"]    = "prog";
  d["i"]    = idx;
  d["n"]    = total;
  d["mask"] = mask;
  d["cue"]  = lights ? "light" : "sound";
  String out;
  serializeJson(d, out);
  sendJson(out);
}

// ---------------------------------------------------------------------------
//  Серверээс ирсэн команд
// ---------------------------------------------------------------------------
void handleMessage(uint8_t* payload, size_t len) {
  JsonDocument d;
  if (deserializeJson(d, payload, len)) {
    Serial.println("[WS] JSON aldaa");
    return;
  }
  const char* t = d["t"] | "";

  // ---- Нэвтрэлтийн хариу ----
  if (!strcmp(t, "auth_ok")) {
    authOk    = true;
    isClaimed = d["claimed"] | false;
    devName   = String((const char*)(d["name"] | ""));
    state     = net::LINK_READY;
    Serial.printf("[WS] nevterlee. claimed=%d name=%s\n", isClaimed, devName.c_str());
    sendState();
    return;
  }
  if (!strcmp(t, "error")) {
    Serial.printf("[WS] SERVER ALDAA: %s\n", (const char*)(d["msg"] | "?"));
    return;
  }
  if (!authOk) return;    // нэвтрэхээс өмнө бусад команд хүчингүй

  // ---- Тохиргоо ----
  if (!strcmp(t, "cfg")) {
    game::Config gc;
    gc.level       = d["level"]       | 1;
    gc.mode        = d["mode"]        | 0;
    gc.limb        = d["limb"]        | 0;
    gc.gapMs       = d["gapMs"]       | 400;
    gc.timeoutMs   = d["timeoutMs"]   | 0;
    gc.countdownMs = d["countdownMs"] | 3000;
    gc.lights      = d["lights"]      | true;
    gc.requireRelease = d["requireRelease"] | true;
    gc.playerId    = d["player"]      | 0;

    uint16_t masks[MAX_STEPS];
    uint16_t n = 0;
    for (JsonVariant v : d["seq"].as<JsonArray>()) {
      if (n >= MAX_STEPS) break;
      masks[n++] = (uint16_t)(v.as<uint32_t>() & ALL_MASK);
    }

    bool ok = game::configure(gc, masks, n);

    // Офлайн тоглоход хэрэгтэй тул кэшлэнэ
    CachedCfg cc;
    cc.level = gc.level; cc.mode = gc.mode; cc.limb = gc.limb;
    cc.steps = n; cc.gapMs = gc.gapMs; cc.timeoutMs = gc.timeoutMs;
    cc.countdownMs = gc.countdownMs; cc.lights = gc.lights;
    cc.playerId = gc.playerId;
    store::saveCachedCfg(cc);

    JsonDocument r;
    r["t"]     = ok ? "cfg_ok" : "error";
    if (ok) r["steps"] = n; else r["msg"] = "bad-seq";
    String out; serializeJson(r, out); sendJson(out);
    Serial.printf("[CFG] lv=%u mode=%u limb=%u steps=%u cue=%s\n",
                  gc.level, gc.mode, gc.limb, n, gc.lights ? "GEREL" : "DUU");
    sendState();
    return;
  }

  // ---- Эхлүүлэх ----
  if (!strcmp(t, "start")) {
    uint32_t sid = d["sid"] | 0;
    if (!game::start(sid, false)) {
      JsonDocument r;
      r["t"]   = "error";
      r["msg"] = game::reportPending() ? "report-pending" : "no-config";
      String out; serializeJson(r, out); sendJson(out);
      return;
    }
    Serial.printf("[RUN] sid=%lu ehellee\n", (unsigned long)sid);
    sendState();
    return;
  }

  // ---- Зогсоох ----
  if (!strcmp(t, "stop")) {
    game::stop("aborted");
    sendState();
    return;
  }

  // ---- Реле тест ----
  if (!strcmp(t, "test")) {
    uint16_t m  = (uint16_t)(d["mask"] | (int)ALL_MASK) & ALL_MASK;
    uint32_t ms = d["ms"] | 400;
    if (ms > 2000) ms = 2000;
    io::relayPulse(m, ms);
    JsonDocument r; r["t"] = "test_ok"; r["mask"] = m;
    String out; serializeJson(r, out); sendJson(out);
    return;
  }

  // ---- Тайлан хүлээн авсан ----
  if (!strcmp(t, "report_ok")) {
    Serial.printf("[RPT] server batallaa (%s)\n",
                  inflightFile.length() ? inflightFile.c_str() : "RAM");
    if (inflightFile.length()) store::queueRemove(inflightFile);
    awaitingAck  = false;
    inflightFile = "";
    inflightCopy = "";
    sendState();
    return;
  }

  if (!strcmp(t, "ping")) {
    JsonDocument r; r["t"] = "pong"; r["up"] = millis() / 1000;
    String out; serializeJson(r, out); sendJson(out);
    return;
  }

  if (!strcmp(t, "state?")) { sendState(); return; }
}

void wsEvent(WStype_t type, uint8_t* payload, size_t len) {
  switch (type) {
    case WStype_CONNECTED:
      wsUp = true;
      state = net::LINK_AUTH;
      Serial.println("[WS] holbogdloo, nevtrelt ilgeej bna");
      sendHello();
      break;
    case WStype_DISCONNECTED:
      if (wsUp) Serial.println("[WS] salsan");
      wsUp = false; authOk = false;
      state = (WiFi.status() == WL_CONNECTED) ? net::LINK_WS : net::LINK_WIFI;
      // Дамжуулж байсан тайлан хаягдахгүй — дараалалд хадгална
      if (awaitingAck) {
        if (inflightFile.length() == 0 && inflightCopy.length()) {
          store::queuePush(inflightCopy);
        }
        awaitingAck  = false;
        inflightFile = "";
        inflightCopy = "";
      }
      break;
    case WStype_TEXT:
      handleMessage(payload, len);
      break;
    default:
      break;
  }
}

// ---------------------------------------------------------------------------
//  Тайлан дамжуулалт
// ---------------------------------------------------------------------------
void pushReportToQueue() {
  String rep = game::buildReport(ident.id, time(nullptr), makeRid());
  bool ok = store::queuePush(rep);
  Serial.printf("[RPT] oflain hadgallaa (%u bait) %s\n",
                (unsigned)rep.length(), ok ? "OK" : "AMJILTGUI");
  game::reportSent();
}

void sendLiveReport() {
  String rep = game::buildReport(ident.id, time(nullptr), makeRid());
  Serial.printf("[RPT] ilgeej bna (%u bait)\n", (unsigned)rep.length());
  inflightCopy = rep;          // ack ирэхгүй бол дараалалд хийхэд
  inflightFile = "";
  awaitingAck  = true;
  ackSince     = millis();
  sendJson(rep);
  game::reportSent();          // RAM буферийг чөлөөлнө
}

void sendQueuedReport() {
  String name = store::queueFirst();
  if (name.length() == 0) return;
  String rep = store::queueRead(name);
  if (rep.length() == 0) { store::queueRemove(name); return; }
  Serial.printf("[RPT] darallaas ilgeej bna: %s (%u bait)\n",
                name.c_str(), (unsigned)rep.length());
  inflightFile = name;
  inflightCopy = "";           // файл дээр хэвээр байгаа
  awaitingAck  = true;
  ackSince     = millis();
  sendJson(rep);
}

void connectWifi() {
  if (!cfg.valid()) { state = net::LINK_OFF; return; }
  Serial.printf("[WIFI] holbogdoj bna: %s\n", cfg.ssid.c_str());
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);              // хэмжилтийн саатлыг багасгана
  WiFi.setAutoReconnect(true);
  WiFi.begin(cfg.ssid.c_str(), cfg.pass.length() ? cfg.pass.c_str() : nullptr);
  lastWifiTry = millis();
  state = net::LINK_WIFI;
}

void startWs() {
  String path = cfg.path.length() ? cfg.path : String(DEFAULT_WS_PATH);
  Serial.printf("[WS] %s://%s:%u%s\n", cfg.tls ? "wss" : "ws",
                cfg.host.c_str(), cfg.port, path.c_str());
  if (cfg.tls) {
#if WSS_INSECURE
    // Сертификат шалгахгүй: холболт шифрлэгдсэн ч MITM-ээс хамгаалагдаагүй.
    // config.h доторх WSS_INSECURE-г 0 болгож CA сертификат тавихыг зөвлөнө.
    ws.beginSSL(cfg.host.c_str(), cfg.port, path.c_str());
#else
    ws.beginSslWithCA(cfg.host.c_str(), cfg.port, path.c_str(), WSS_CA_CERT);
#endif
  } else {
    ws.begin(cfg.host.c_str(), cfg.port, path.c_str());
  }
  ws.onEvent(wsEvent);
  ws.setReconnectInterval(RECONNECT_MS);
  ws.enableHeartbeat(15000, 5000, 2);
  state = net::LINK_WS;
}

}  // namespace

namespace net {

void begin(const NetConfig& c, const Identity& id) {
  cfg   = c;
  ident = id;
  game::onProgress(onProgress);
  if (!cfg.valid()) { state = LINK_OFF; return; }
  connectWifi();
}

void tick() {
  if (state == LINK_OFF) return;

  // ---- WiFi ----
  if (WiFi.status() != WL_CONNECTED) {
    state = LINK_WIFI;                 // WS клиент өөрөө дахин холбогдоно
    if (millis() - lastWifiTry > WIFI_RETRY_MS) {
      Serial.println("[WIFI] dahin holbogdoh oroldlogo");
      WiFi.disconnect();
      connectWifi();
    }
  } else {
    if (!wsStarted) {
      Serial.printf("[WIFI] OK  IP=%s  RSSI=%d\n",
                    WiFi.localIP().toString().c_str(), WiFi.RSSI());
      // Цагийг тааруулна — офлайн үеийн хугацааг зөв бүртгэхэд хэрэгтэй
      configTime(0, 0, "pool.ntp.org", "time.google.com");
      startWs();
      wsStarted = true;
    }
    ws.loop();
  }

  // ---- Тайлан: үе дуусмагц НЭГ УДАА ----
  if (game::reportPending()) {
    if (state == LINK_READY && !awaitingAck) {
      sendLiveReport();
    } else if (state != LINK_READY) {
      pushReportToQueue();           // сүлжээгүй — дараа upload хийнэ
    }
    // LINK_READY боловч өмнөх ack хүлээж байвал дараагийн tick-д илгээнэ
  }

  // ---- Ack хэт хоцорвол ----
  if (awaitingAck && millis() - ackSince > ACK_TIMEOUT_MS) {
    Serial.println("[RPT] ack irsengui");
    if (inflightFile.length() == 0 && inflightCopy.length()) {
      store::queuePush(inflightCopy);
    }
    awaitingAck  = false;
    inflightFile = "";
    inflightCopy = "";
  }

  // ---- Дарааллыг хоослох (үе явж байхад хийхгүй) ----
  if (state == LINK_READY && !awaitingAck && !game::isRunning()
      && !game::reportPending() && store::queueCount() > 0) {
    sendQueuedReport();
  }

  // ---- Heartbeat ----
  if (state == LINK_READY && millis() - lastHb > HEARTBEAT_MS) {
    lastHb = millis();
    JsonDocument d;
    d["t"]    = "hb";
    d["up"]   = millis() / 1000;
    d["rssi"] = WiFi.RSSI();
    d["q"]    = store::queueCount();
    d["heap"] = ESP.getFreeHeap();
    String out; serializeJson(d, out); sendJson(out);
  }
}

Link link()            { return state; }
const char* linkName() { return STATE_NAMES[state]; }
bool ready()           { return state == LINK_READY; }
bool claimed()         { return isClaimed; }
String deviceName()    { return devName; }
int8_t rssi()          { return (WiFi.status() == WL_CONNECTED) ? (int8_t)WiFi.RSSI() : 0; }
uint16_t pendingReports() { return store::queueCount(); }

}  // namespace net
