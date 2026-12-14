#pragma once
// ===========================================================================
//  ОРОЛТ/ГАРАЛТ — 8 товч (дебаунстай), 8 реле
//  Маск нь 16 битийн: bit0..bit3 = ГАР 1-4, bit4..bit7 = ХӨЛ 1-4
// ===========================================================================
#include <Arduino.h>
#include "config.h"

namespace io {

void begin();

// --- Реле ---
void relaysApplyMask(uint16_t mask);
void relaysAllOff();
/** Тестийн зориулалтаар: маскийг ms хугацаанд татаад унтраана (blocking). */
void relayPulse(uint16_t mask, uint32_t ms);

// --- Товч ---
/**
 * Товчийг уншиж дебаунс хийнэ. Нэг loop-д ЗӨВХӨН НЭГ УДАА дуудна.
 * pressedEvt[i] / releasedEvt[i] нь энэ дуудлагад гарсан фронтыг заана.
 */
void scan(bool* pressedEvt, bool* releasedEvt);

/** Одоо дарагдаж байгаа бүх товчны маск. */
uint16_t downMask();
/** Тухайн товч хэзээ дарагдсан (абсолют millis). */
uint32_t downAt(uint8_t i);
/** Тухайн товч хичнээн хугацаа дарагдсаар байгаа (0 = дарагдаагүй). */
uint32_t heldFor(uint8_t i);

// --- BOOT товч (GPIO0) ---
/** BOOT дарагдсан эсэх (LOW = дарагдсан). */
bool bootPressed();
/** BOOT тасралтгүй хичнээн хугацаа дарагдсан (0 = дарагдаагүй). */
uint32_t bootHeldFor();

// --- Статус LED ---
enum LedMode : uint8_t {
  LED_SETUP,      // тохиргооны hotspot — хоёр удаа анивчиж, амарна
  LED_WIFI,       // WiFi хайж байна — хурдан анивчина
  LED_LINKING,    // WiFi OK, сервер хайж байна — дунд хурдтай
  LED_READY,      // сервертэй холбогдсон — удаан анивчина
  LED_RUNNING,    // үе явж байна — асаалттай
  LED_OFFLINE,    // офлайн тоглож байна — хоёр анивчилт
  LED_WIPE        // WiFi устгаж байна — маш хурдан
};
void ledMode(LedMode m);
void ledTick();

}  // namespace io
