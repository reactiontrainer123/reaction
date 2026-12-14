#pragma once
// ===========================================================================
//  СҮЛЖЭЭ — WiFi (STA) + WebSocket КЛИЕНТ public сервер рүү
//
//  Холболтын чиглэл ЭРГЭСЭН: өмнө нь сервер ESP32 рүү залгадаг байсан.
//  Одоо ESP32 нь интернэтээр гарч сервер рүү залгана. Тул NAT, port
//  forwarding, тогтмол IP шаардлагагүй.
//
//  Нэвтрэлт: төхөөрөмж өөрийн ID + Key-гээ илгээнэ. Сервер эзэмшигч
//  аккаунттай холбогдсон эсэхийг шалгана.
// ===========================================================================
#include <Arduino.h>
#include "store.h"

namespace net {

enum Link : uint8_t {
  LINK_OFF = 0,     // WiFi тохиргоо байхгүй
  LINK_WIFI,        // WiFi хайж байна
  LINK_WS,          // WiFi OK, сервер рүү залгаж байна
  LINK_AUTH,        // WS OK, нэвтрэлт хүлээж байна
  LINK_READY        // бүрэн холбогдсон
};

void begin(const NetConfig& cfg, const Identity& id);
void tick();

Link link();
const char* linkName();
bool ready();
/** Сервер төхөөрөмжийг аккаунтад холбосон эсэх. */
bool claimed();
/** Эзэмшигчийн өгсөн төхөөрөмжийн нэр ("" = байхгүй). */
String deviceName();
int8_t rssi();

/** Дараалалд хэдэн тайлан хүлээж байна. */
uint16_t pendingReports();

}  // namespace net
