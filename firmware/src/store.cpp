#include "store.h"
#include "config.h"
#include <Preferences.h>
#include <LittleFS.h>
#include <WiFi.h>
#include <esp_system.h>

// esp_read_mac() / ESP_MAC_WIFI_STA нь ESP-IDF 5 (arduino-esp32 3.x) дээр
// esp_mac.h дотор, түүнээс өмнө esp_system.h дотор зарлагддаг. Хоёуланг
// дэмжихийн тулд нөхцөлт include хийнэ — эс бөгөөс Arduino IDE дээр
// "'ESP_MAC_WIFI_STA' was not declared in this scope" гэж унана.
#if __has_include(<esp_mac.h>)
  #include <esp_mac.h>
#endif
#if __has_include(<esp_random.h>)
  #include <esp_random.h>          // esp_random() — мөн адил зөөгдсөн
#endif

namespace {

Preferences prefs;
const char* NS = "rt";          // NVS namespace
const char* QDIR = "/q";        // офлайн дарааллын сан
bool fsReady = false;

// Хоёрдмол утгатай тэмдэгтүүдийг хассан алфавит (0/O, 1/I/l зэргийг)
const char KEY_ALPHABET[] = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

String makeKey(uint8_t len = 24) {
  String s;
  s.reserve(len);
  for (uint8_t i = 0; i < len; i++) {
    // esp_random() нь тоног төхөөрөмжийн RNG — WiFi асаалттай үед жинхэнэ random
    s += KEY_ALPHABET[esp_random() % (sizeof(KEY_ALPHABET) - 1)];
  }
  return s;
}

String macSuffix() {
  uint8_t mac[6];
  esp_read_mac(mac, ESP_MAC_WIFI_STA);
  char buf[7];
  snprintf(buf, sizeof(buf), "%02X%02X%02X", mac[3], mac[4], mac[5]);
  return String(buf);
}

}  // namespace

namespace store {

void begin() {
  prefs.begin(NS, false);

  // --- Key: зөвхөн эхний boot-д үүснэ ---
  if (prefs.getString("key", "").length() < 8) {
    String k = makeKey();
    prefs.putString("key", k);
    Serial.printf("[STORE] shine Key uusgelee: %s\n", k.c_str());
  }

  // --- LittleFS: true = шаардлагатай бол форматална ---
  fsReady = LittleFS.begin(true);
  if (!fsReady) {
    Serial.println("[STORE] LittleFS amjiltgui - oflain daraalal ajillahgui");
  } else if (!LittleFS.exists(QDIR)) {
    LittleFS.mkdir(QDIR);
  }
}

Identity identity() {
  Identity id;
  id.id  = String("RT-") + macSuffix();
  id.key = prefs.getString("key", "");
  return id;
}

String regenerateKey() {
  String k = makeKey();
  prefs.putString("key", k);
  return k;
}

NetConfig netConfig() {
  NetConfig c;
  c.ssid = prefs.getString("ssid", "");
  c.pass = prefs.getString("pass", "");
  c.host = prefs.getString("host", DEFAULT_WS_HOST);
  c.port = prefs.getUShort("port", DEFAULT_WS_PORT);
  c.path = prefs.getString("path", DEFAULT_WS_PATH);
  c.tls  = prefs.getBool("tls", DEFAULT_WS_TLS);
  return c;
}

void saveNetConfig(const NetConfig& c) {
  prefs.putString("ssid", c.ssid);
  prefs.putString("pass", c.pass);
  prefs.putString("host", c.host);
  prefs.putUShort("port", c.port);
  prefs.putString("path", c.path);
  prefs.putBool("tls", c.tls);
  Serial.printf("[STORE] WiFi hadgallaa: %s -> %s:%u%s\n",
                c.ssid.c_str(), c.host.c_str(), c.port, c.path.c_str());
}

void clearNetConfig() {
  prefs.remove("ssid");
  prefs.remove("pass");
  prefs.remove("host");
  prefs.remove("port");
  prefs.remove("path");
  prefs.remove("tls");
  Serial.println("[STORE] WiFi tohirgoo ustlaa");
}

CachedCfg cachedCfg() {
  CachedCfg c;
  c.level       = prefs.getUChar("c_level", 1);
  c.mode        = prefs.getUChar("c_mode", 0);
  c.limb        = prefs.getUChar("c_limb", 0);
  c.steps       = prefs.getUShort("c_steps", 0);
  c.gapMs       = prefs.getUShort("c_gap", 400);
  c.timeoutMs   = prefs.getUShort("c_to", 0);
  c.countdownMs = prefs.getUShort("c_cd", 3000);
  c.lights      = prefs.getBool("c_lights", true);
  c.playerId    = prefs.getInt("c_player", 0);
  return c;
}

void saveCachedCfg(const CachedCfg& c) {
  prefs.putUChar("c_level", c.level);
  prefs.putUChar("c_mode", c.mode);
  prefs.putUChar("c_limb", c.limb);
  prefs.putUShort("c_steps", c.steps);
  prefs.putUShort("c_gap", c.gapMs);
  prefs.putUShort("c_to", c.timeoutMs);
  prefs.putUShort("c_cd", c.countdownMs);
  prefs.putBool("c_lights", c.lights);
  prefs.putInt("c_player", c.playerId);
}

// ===========================================================================
//  Офлайн дараалал
// ===========================================================================
bool queuePush(const String& json) {
  if (!fsReady) return false;
  if (queueCount() >= MAX_QUEUE_FILES) {
    // Дараалал дүүрсэн: хамгийн эртнийг хаяна (шинэ үр дүн илүү хэрэгтэй)
    String old = queueFirst();
    if (old.length()) {
      Serial.printf("[QUEUE] duurlee, hamgiin ertniig hayalaa: %s\n", old.c_str());
      queueRemove(old);
    }
  }
  // Файлын нэр = millis + random → дараалал хадгалагдана
  char name[40];
  snprintf(name, sizeof(name), "%s/%010lu%03lu.json",
           QDIR, (unsigned long)(millis() / 1000), (unsigned long)(esp_random() % 1000));
  File f = LittleFS.open(name, FILE_WRITE);
  if (!f) {
    Serial.println("[QUEUE] fail bichij chadsangui");
    return false;
  }
  size_t n = f.print(json);
  f.close();
  bool ok = (n == json.length());
  Serial.printf("[QUEUE] %s (%u bait) %s\n", name, (unsigned)n, ok ? "OK" : "BURUU");
  if (!ok) LittleFS.remove(name);
  return ok;
}

uint16_t queueCount() {
  if (!fsReady) return 0;
  File dir = LittleFS.open(QDIR);
  if (!dir || !dir.isDirectory()) return 0;
  uint16_t n = 0;
  File f;
  while ((f = dir.openNextFile())) {
    if (!f.isDirectory()) n++;
    f.close();
  }
  dir.close();
  return n;
}

String queueFirst() {
  if (!fsReady) return "";
  File dir = LittleFS.open(QDIR);
  if (!dir || !dir.isDirectory()) return "";
  String best = "";
  File f;
  while ((f = dir.openNextFile())) {
    if (!f.isDirectory()) {
      String n = f.name();
      // f.name() нь зарим core хувилбарт зөвхөн файлын нэр, заримд бүтэн зам
      int slash = n.lastIndexOf('/');
      if (slash >= 0) n = n.substring(slash + 1);
      if (best.length() == 0 || n < best) best = n;
    }
    f.close();
  }
  dir.close();
  return best;
}

String queueRead(const String& name) {
  if (!fsReady || name.length() == 0) return "";
  File f = LittleFS.open(String(QDIR) + "/" + name, FILE_READ);
  if (!f) return "";
  String s = f.readString();
  f.close();
  return s;
}

void queueRemove(const String& name) {
  if (!fsReady || name.length() == 0) return;
  LittleFS.remove(String(QDIR) + "/" + name);
}

}  // namespace store
