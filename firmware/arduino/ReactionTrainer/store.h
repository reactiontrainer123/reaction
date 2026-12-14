#pragma once
// ===========================================================================
//  ХАДГАЛАЛТ
//    * Preferences (NVS) — төхөөрөмжийн ID/Key, WiFi, серверийн хаяг,
//                          хамгийн сүүлд серверээс ирсэн тохиргоо
//    * LittleFS          — офлайн үеийн үр дүнгийн дараалал (JSON файлууд)
//
//  ЖИЧ: ESP32 дээр EEPROM нь NVS дээр эмуляцлагдсан хуучин API. Шинэ код
//       Preferences (NVS)-ийг шууд хэрэглэх нь зөв — бат бөх, илүү том.
// ===========================================================================
#include <Arduino.h>

// --- Төхөөрөмжийн хувийн мэдээлэл --------------------------------------
struct Identity {
  String id;     // "RT-A1B2C3"  (MAC-аас, хэзээ ч өөрчлөгдөхгүй)
  String key;    // 24 тэмдэгт, эхний boot-д санамсаргүй үүснэ
};

// --- WiFi болон серверийн тохиргоо --------------------------------------
struct NetConfig {
  String   ssid;
  String   pass;
  String   host;
  uint16_t port;
  String   path;
  bool     tls;
  bool     valid() const { return ssid.length() > 0; }
};

// --- Серверээс ирсэн хамгийн сүүлийн тохиргоо (офлайн тоглоход) ---------
struct CachedCfg {
  uint8_t  level;        // 1..3
  uint8_t  mode;         // 0=single 1=pair 2=mixed
  uint8_t  limb;         // 0=hand 1=foot 2=both
  uint16_t steps;
  uint16_t gapMs;
  uint16_t timeoutMs;
  uint16_t countdownMs;
  bool     lights;       // true=гэрэл, false=дуу
  int32_t  playerId;     // 0 = тодорхойгүй (сервер дээр дараа нь оноогдоно)
  bool     valid() const { return steps > 0; }
};

namespace store {

void       begin();

Identity   identity();
/** Key-г шинээр үүсгэнэ (зөвхөн хэрэглэгч хүсвэл). */
String     regenerateKey();

NetConfig  netConfig();
void       saveNetConfig(const NetConfig& c);
/** WiFi болон серверийн хаягийг устгана. ID/Key, дараалал үлдэнэ. */
void       clearNetConfig();

CachedCfg  cachedCfg();
void       saveCachedCfg(const CachedCfg& c);

// --- Офлайн дараалал ----------------------------------------------------
/** Үр дүнгийн JSON-г дараалалд хадгална. true = хадгалагдсан. */
bool       queuePush(const String& json);
/** Дараалалд хэдэн үе байгаа. */
uint16_t   queueCount();
/** Хамгийн эртний файлын нэрийг авна ("" = хоосон). */
String     queueFirst();
/** Файлын агуулгыг уншина. */
String     queueRead(const String& name);
/** Файлыг устгана (upload батлагдсаны дараа). */
void       queueRemove(const String& name);

}  // namespace store
