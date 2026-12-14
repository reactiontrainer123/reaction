#pragma once
// ===========================================================================
//  ТОГЛООМЫН ТӨЛӨВИЙН МАШИН
//
//  ЧУХАЛ ӨӨРЧЛӨЛТ: цагийн хэмжилтийг үе явж байх хооронд серверт
//  илгээхгүй. Бүх алхам, бүх даралтыг RAM-д бүртгээд, үе ДУУСМАГЦ
//  (эсвэл серверээс `stop` ирмэгц) НЭГ УДАА `report` болгож илгээнэ.
//
//  Хэмжилт бүхэлдээ ESP32 дээр millis()-ээр хийгдэнэ — сүлжээний саатал
//  нөлөөлөхгүй.
// ===========================================================================
#include <Arduino.h>
#include "config.h"
#include "seq.h"

namespace game {

enum State : uint8_t {
  ST_IDLE = 0,      // тохиргоогүй
  ST_ARMED,         // дараалал ачаалагдсан, start хүлээж байна
  ST_COUNTDOWN,     // 3-2-1
  ST_STEP_ON,       // гэрэл асаалттай, зөв товч хүлээж байна
  ST_RELEASE_WAIT,  // зөв дарагдсан, суллахыг хүлээж байна
  ST_GAP,           // дараагийн алхам хүртэлх завсар
  ST_REPORT         // үе дууссан, report илгээхийг хүлээж байна
};

/** Серверээс ирсэн (эсвэл офлайн үүсгэсэн) үеийн тохиргоо. */
struct Config {
  uint8_t  level       = 1;
  uint8_t  mode        = seq::M_SINGLE;
  uint8_t  limb        = seq::L_HAND;
  uint16_t gapMs       = 400;
  uint16_t timeoutMs   = 0;      // 0 = хязгааргүй
  uint16_t countdownMs = 3000;
  bool     lights      = true;   // true = реле асна, false = веб дуу тоглуулна
  bool     requireRelease = true;
  int32_t  playerId    = 0;
};

void  begin();

/** Дарааллыг ачаална. mask массив нь 16 битийн маскууд. */
bool  configure(const Config& cfg, const uint16_t* masks, uint16_t count);
/** Офлайн: кэшлэсэн тохиргооноос дараалал өөрөө үүсгэнэ. */
bool  configureOffline(const Config& cfg, uint16_t steps);

/** Үе эхлүүлнэ. sid = серверийн session id (офлайн үед 0). */
bool  start(uint32_t sid, bool offline);
/** Таслана. Хуримтлуулсан өгөгдөл report-д үлдэнэ. */
void  stop(const char* reason);

/**
 * Loop-д дуудна. Товчны фронтыг ГАДНААС өгнө — io::scan()-г нэг loop-д
 * зөвхөн нэг удаа дуудахыг баталгаажуулахын тулд (тохиргооны горимд
 * game ажиллахгүй ч BOOT товч уншигдах ёстой).
 */
void  tick(const bool* pressedEvt, const bool* releasedEvt);

State state();
const char* stateName();
uint16_t    stepIndex();
uint16_t    stepCount();
uint32_t    sessionId();
bool        isOffline();
bool        isRunning();

/** Үе дууссан бөгөөд report илгээгдээгүй байна. */
bool  reportPending();
/**
 * Хуримтлуулсан бүх хэмжилтийг JSON болгоно (нэг удаагийн upload).
 * `rid` нь тайлангийн дахин давтагдашгүй дугаар — дахин илгээхэд ижил хэвээр
 * байх тул сервер давхардлыг (device_id + rid) таньж хаяна.
 */
String buildReport(const String& deviceId, time_t epochNow, const String& rid);
/** Report илгээгдсэн/дараалалд хадгалагдсан гэж тэмдэглэнэ. */
void  reportSent();

/** Явцын жижиг мэдэгдэл (алхам асах үед, ЦАГГҮЙ). nullptr = хэрэггүй. */
void onProgress(void (*cb)(uint16_t idx, uint16_t total, uint16_t mask, bool lights));

}  // namespace game
