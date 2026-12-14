#include "io.h"

namespace {

bool     stable[BTN_COUNT]  = {false};
bool     lastRaw[BTN_COUNT] = {false};
uint32_t lastChg[BTN_COUNT] = {0};
uint32_t downMs[BTN_COUNT]  = {0};

uint32_t bootDownMs = 0;
bool     bootStable = false;
bool     bootRaw    = false;
uint32_t bootChg    = 0;

io::LedMode ledCur = io::LED_WIFI;

inline void relayWrite(uint8_t idx, bool on) {
#if RELAY_ACTIVE_LOW
  digitalWrite(RELAY_PIN[idx], on ? LOW : HIGH);
#else
  digitalWrite(RELAY_PIN[idx], on ? HIGH : LOW);
#endif
}

}  // namespace

namespace io {

// GPIO 34..39 нь ESP32 дээр ЗӨВХӨН ОРОЛТ: гаралт болгож болохгүй бөгөөд
// дотоод pull-up ч байхгүй. pinMode(34, OUTPUT) нь алдаа өгөхгүй — зүгээр л
// юу ч хийхгүй. Тиймээс энд гараар шалгаж, сериал дээр хашхирна.
static inline bool inputOnlyPin(uint8_t pin) { return pin >= 34 && pin <= 39; }

void begin() {
  for (uint8_t i = 0; i < BTN_COUNT; i++) {
    // 34..39 дээр INPUT_PULLUP нь чимээгүй ажиллахгүй — пин хөвж, товч
    // өөрөө дарагдсан мэт болно. Тэнд гадна 10k pull-up резистор тавина.
    bool io_ = inputOnlyPin(BTN_PIN[i]);
    pinMode(BTN_PIN[i], io_ ? INPUT : INPUT_PULLUP);
    if (io_) {
      Serial.printf("[IO] ANHAAR: GPIO%u (tovch %u) - dotood pull-up baihgui. "
                    "Gadna 10k rezistor 3.3V ruu zaaval tavina.\n", BTN_PIN[i], i + 1);
    }
  }

  for (uint8_t i = 0; i < RELAY_COUNT; i++) {
    if (inputOnlyPin(RELAY_PIN[i])) {
      Serial.printf("[IO] ALDAA: GPIO%u (rele %u) ni ZOVHON OROLT! "
                    "Garalt bolgoj bolohgui - config.h dotor oor pin songono "
                    "(jish: 21, 5, 13, 4).\n", RELAY_PIN[i], i + 1);
    }
    pinMode(RELAY_PIN[i], OUTPUT);
  }

  relaysAllOff();
  pinMode(BOOT_BTN_PIN, INPUT_PULLUP);
  pinMode(STATUS_LED_PIN, OUTPUT);
}

// ---------------------------------------------------------------- Реле
void relaysApplyMask(uint16_t mask) {
  for (uint8_t i = 0; i < RELAY_COUNT; i++) relayWrite(i, (mask >> i) & 0x01);
}

void relaysAllOff() { relaysApplyMask(0); }

void relayPulse(uint16_t mask, uint32_t ms) {
  relaysApplyMask(mask & ALL_MASK);
  delay(ms);
  relaysAllOff();
}

// ---------------------------------------------------------------- Товч
void scan(bool* pressedEvt, bool* releasedEvt) {
  uint32_t now = millis();
  for (uint8_t i = 0; i < BTN_COUNT; i++) {
    pressedEvt[i]  = false;
    releasedEvt[i] = false;

    bool raw = (digitalRead(BTN_PIN[i]) == LOW);   // pull-up тул дарахад LOW
    if (raw != lastRaw[i]) {
      lastRaw[i] = raw;
      lastChg[i] = now;
    }
    if ((now - lastChg[i]) >= DEBOUNCE_MS && raw != stable[i]) {
      stable[i] = raw;
      if (raw) {
        downMs[i]     = now;
        pressedEvt[i] = true;
      } else {
        releasedEvt[i] = true;
      }
    }
  }

  // BOOT товч (ижил дебаунс)
  bool braw = (digitalRead(BOOT_BTN_PIN) == LOW);
  if (braw != bootRaw) {
    bootRaw = braw;
    bootChg = now;
  }
  if ((now - bootChg) >= DEBOUNCE_MS && braw != bootStable) {
    bootStable = braw;
    if (braw) bootDownMs = now;
  }
}

uint16_t downMask() {
  uint16_t m = 0;
  for (uint8_t i = 0; i < BTN_COUNT; i++) if (stable[i]) m |= (1u << i);
  return m;
}

uint32_t downAt(uint8_t i) { return (i < BTN_COUNT) ? downMs[i] : 0; }

uint32_t heldFor(uint8_t i) {
  if (i >= BTN_COUNT || !stable[i]) return 0;
  return millis() - downMs[i];
}

bool bootPressed() { return bootStable; }

uint32_t bootHeldFor() {
  if (!bootStable) return 0;
  return millis() - bootDownMs;
}

// ---------------------------------------------------------------- LED
void ledMode(LedMode m) { ledCur = m; }

void ledTick() {
  uint32_t t = millis();
  bool on = false;
  switch (ledCur) {
    case LED_SETUP:                                      // ••____••____
      { uint32_t p = t % 1600; on = (p < 120) || (p >= 300 && p < 420); } break;
    case LED_WIFI:    on = (t / 150)  % 2; break;        // хурдан
    case LED_LINKING: on = (t / 400)  % 2; break;        // дунд
    case LED_READY:   on = (t / 1200) % 2; break;        // удаан
    case LED_RUNNING: on = true;           break;        // тасралтгүй
    case LED_OFFLINE:                                    // ••______
      { uint32_t p = t % 2000; on = (p < 100) || (p >= 250 && p < 350); } break;
    case LED_WIPE:    on = (t / 60)   % 2; break;        // маш хурдан
  }
  digitalWrite(STATUS_LED_PIN, on ? HIGH : LOW);
}

}  // namespace io
