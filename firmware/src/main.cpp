// ===========================================================================
//  ESP32 Reaction Trainer  --  firmware v3
//
//  8 товч (ГАР 1-4, ХӨЛ 1-4)  /  8 реле-гэрэл
//
//  Ажиллагаа:
//    1. Асахдаа хадгалсан WiFi-г шалгана.
//         • Байхгүй бол "RT-Setup-XXXXXX" hotspot цацаж тохиргооны хуудас
//           үзүүлнэ (төхөөрөмжийн ID/Key мөн энд харагдана).
//         • Байвал тэр сүлжээнд холбогдоод public сервер рүү WebSocket
//           КЛИЕНТ болж залгана.
//    2. Сервер `cfg`-ээр үеийн дарааллыг, `start`-аар эхлүүлэх дохиог өгнө.
//    3. Үеийн БҮХ хэмжилтийг RAM-д хуримтлуулна — завсарт юу ч илгээхгүй.
//    4. Үе дуусмагц (эсвэл `stop` ирмэгц) бүх цагийг НЭГ УДАА `report`
//       болгож илгээнэ. Сүлжээгүй бол LittleFS-д хадгалж, дараа upload хийнэ.
//    5. BOOT товчийг 5 секунд дарвал хадгалсан WiFi устаж, дахин тохируулна.
//    6. Сүлжээгүй үед ГАР-1 товчийг 2 секунд дарвал хамгийн сүүлийн
//       тохиргоогоор офлайн үе эхэлнэ.
// ===========================================================================

#include <Arduino.h>
#include <WiFi.h>
#include "config.h"
#include "store.h"
#include "io.h"
#include "game.h"
#include "net.h"
#include "provision.h"

// --- Горим ---
enum Mode : uint8_t { MODE_SETUP, MODE_RUN };
Mode mode = MODE_RUN;

Identity  ident;
NetConfig netcfg;

// --- BOOT товчны урсгал ---
bool     wiping       = false;
bool     wipeArmedLed = false;

// --- Офлайн эхлүүлэх урсгал ---
bool offlineArmed   = false;   // товч барьж байгаад тоологдсон
bool offlineWaiting = false;   // бүх товч суллахыг хүлээж байна

// ---------------------------------------------------------------------------
//  BOOT товч: 5 секунд → WiFi устгаад дахин асна
// ---------------------------------------------------------------------------
void handleBootButton() {
  uint32_t held = io::bootHeldFor();

  if (held == 0) {
    if (wipeArmedLed && !wiping) wipeArmedLed = false;   // эрт суллав
    return;
  }

  // 1 секундээс хойш LED-ээр "бүртгэгдэж байна" гэж харуулна
  if (held > 1000 && !wipeArmedLed) {
    wipeArmedLed = true;
    io::ledMode(io::LED_WIPE);
    Serial.println(F("[BOOT] barij bna... 5 sekund hurtel"));
  }

  if (held >= BOOT_HOLD_MS && !wiping) {
    wiping = true;
    Serial.println(F("[BOOT] WiFi tohirgoog ustgaj bna"));
    io::relaysAllOff();
    store::clearNetConfig();
    // Хэрэглэгчид мэдэгдэхийн тулд бүх реле 2 удаа цохино
    for (uint8_t i = 0; i < 2; i++) {
      io::relayPulse(ALL_MASK, 150);
      delay(150);
    }
    Serial.println(F("[BOOT] dahin asch bna"));
    delay(300);
    ESP.restart();
  }
}

// ---------------------------------------------------------------------------
//  Офлайн үе: ГАР-1 товчийг 2 секунд дарах
// ---------------------------------------------------------------------------
void handleOfflineStart() {
  // Зөвхөн сүлжээгүй, үе явахгүй, илгээгээгүй тайлан байхгүй үед
  bool allowed = !net::ready() && !game::isRunning() && !game::reportPending();

  if (!allowed) { offlineArmed = false; offlineWaiting = false; return; }

  if (offlineWaiting) {
    // Товчнуудыг суллахыг хүлээж байна — эс тэгвээс эхний алхам
    // шууд "дарагдсан" гэж тооцогдоно
    if (io::downMask() == 0) {
      offlineWaiting = false;
      if (game::start(0, true)) {
        Serial.println(F("[OFFLINE] ue ehellee"));
        io::ledMode(io::LED_OFFLINE);
      }
    }
    return;
  }

  if (io::heldFor(0) >= OFFLINE_HOLD_MS && !offlineArmed) {
    offlineArmed = true;
    CachedCfg cc = store::cachedCfg();
    if (!cc.valid()) {
      Serial.println(F("[OFFLINE] kesh tohirgoo baihgui - эхлээд онлайн нэг удаа тохируулна"));
      io::relayPulse(ALL_MASK, 400);          // алдааны дохио
      return;
    }
    game::Config gc;
    gc.level       = cc.level;
    gc.mode        = cc.mode;
    gc.limb        = cc.limb;
    gc.gapMs       = cc.gapMs;
    gc.timeoutMs   = cc.timeoutMs;
    gc.countdownMs = cc.countdownMs;
    gc.lights      = cc.lights;
    gc.playerId    = cc.playerId;
    if (!game::configureOffline(gc, cc.steps)) {
      Serial.println(F("[OFFLINE] daraalal uusgej chadsangui"));
      return;
    }
    Serial.printf("[OFFLINE] lv=%u mode=%u limb=%u steps=%u player=%ld\n",
                  cc.level, cc.mode, cc.limb, cc.steps, (long)cc.playerId);
    offlineWaiting = true;      // товч суллахыг хүлээнэ
  }

  if (io::heldFor(0) == 0) offlineArmed = false;
}

// ---------------------------------------------------------------------------
//  Чөлөөт горим
//
//  Үе явахгүй байх үед дарсан товчны гэрэл шууд асна. Сервер унтраалттай,
//  WiFi тохируулаагүй ч ажиллана — хайрцгийг тэжээлд залгахад л болно.
//
//  Үе эхэлмэгц (ST_COUNTDOWN) автоматаар унтарна, эс бөгөөс хүүхэд товч
//  дараад хариуг нь харчихна. Энэ функц game::tick()-ээс ӨМНӨ дуудагдах
//  ёстой — тэгж байж үеийн гэрлийг дарж бичихгүй.
// ---------------------------------------------------------------------------
void handleFreePlay() {
#if FREEPLAY
  static uint16_t freeMask  = 0;
  static uint32_t lastWrite = 0;

  if (game::isRunning()) {
    if (freeMask) { io::relaysAllOff(); freeMask = 0; }
    return;
  }

  uint16_t m   = io::downMask() & ALL_MASK;
  uint32_t now = millis();
  // Өөрчлөгдөхөд, мөн үе үе дахин бичнэ: реле тест зэрэг гаднын бичилтийн
  // дараа өөрийгөө засахын тулд.
  if (m != freeMask || now - lastWrite >= FREEPLAY_REFRESH_MS) {
    io::relaysApplyMask(m);
    freeMask  = m;
    lastWrite = now;
  }
#endif
}

// ---------------------------------------------------------------------------
//  LED-ийн төлөв
// ---------------------------------------------------------------------------
void updateLed() {
  if (wipeArmedLed) return;                   // BOOT дарж байна
  if (game::isRunning()) {
    io::ledMode(game::isOffline() ? io::LED_OFFLINE : io::LED_RUNNING);
    return;
  }
  switch (net::link()) {
    case net::LINK_OFF:   io::ledMode(io::LED_SETUP);   break;
    case net::LINK_WIFI:  io::ledMode(io::LED_WIFI);    break;
    case net::LINK_WS:
    case net::LINK_AUTH:  io::ledMode(io::LED_LINKING); break;
    case net::LINK_READY: io::ledMode(io::LED_READY);   break;
  }
}

// ---------------------------------------------------------------------------
//  Ачаалах үеийн реле шалгалт
//
//  Реле бүрийг дараалан нэг удаа татна. Холболт зөв эсэхийг нүдээр, чихээр
//  шалгах хамгийн хурдан арга — шинэ хайрцаг угсарсны дараа тусална.
//  Зөвхөн setup() дотор, нэг удаа ажиллах тул delay() ашиглаж болно.
// ---------------------------------------------------------------------------
void bootRelaySweep() {
  for (uint8_t i = 0; i < RELAY_COUNT; i++) {
    io::relaysApplyMask((uint16_t)1 << i);
    delay(70);
  }
  io::relaysAllOff();
}

// ---------------------------------------------------------------------------
//  Setup
// ---------------------------------------------------------------------------
void setup() {
  Serial.begin(115200);
  delay(250);

  io::begin();            // реле бүгд унтраалттай, товч pull-up
  store::begin();         // NVS + LittleFS, Key үүсгэнэ
  game::begin();

  ident  = store::identity();
  netcfg = store::netConfig();

  Serial.println();
  Serial.println(F("=== ESP32 Reaction Trainer v3 ==="));
  Serial.printf ("ID        : %s\n", ident.id.c_str());
  Serial.printf ("Tovch/rele: %d / %d  (GAR 1-4, HOL 1-4)\n", BTN_COUNT, RELAY_COUNT);
  Serial.printf ("Oflain daraalal: %u ue\n", store::queueCount());

  bootRelaySweep();

  if (!netcfg.valid()) {
    mode = MODE_SETUP;
    provision::begin(ident, netcfg);
  } else {
    mode = MODE_RUN;
    Serial.printf("WiFi      : %s\n", netcfg.ssid.c_str());
    Serial.printf("Server    : %s://%s:%u%s\n", netcfg.tls ? "wss" : "ws",
                  netcfg.host.c_str(), netcfg.port, netcfg.path.c_str());
    net::begin(netcfg, ident);
  }
}

// ---------------------------------------------------------------------------
//  Loop  —  хаана ч delay() байхгүй (реле тест, BOOT устгалтаас бусад)
// ---------------------------------------------------------------------------
void loop() {
  // Товчийг нэг loop-д ЗӨВХӨН НЭГ УДАА уншина
  bool pressedEvt[BTN_COUNT], releasedEvt[BTN_COUNT];
  io::scan(pressedEvt, releasedEvt);

  handleBootButton();
  handleFreePlay();           // game::tick()-ээс ӨМНӨ байх ёстой

  if (mode == MODE_SETUP) {
    provision::tick();
    if (provision::saved()) {
      delay(400);               // хариуг хөтөч рүү гаргаж амжихын тулд
      ESP.restart();
    }
  } else {
    game::tick(pressedEvt, releasedEvt);
    net::tick();
    handleOfflineStart();
  }

  updateLed();
  io::ledTick();
}
