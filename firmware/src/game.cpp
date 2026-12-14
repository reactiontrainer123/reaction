#include "game.h"
#include "io.h"

namespace {

// --- Бүртгэлийн бүтэц (RAM-д хуримтлуулна) ---
struct StepRec {
  uint16_t mask;
  uint32_t tOn;      // үе эхэлснээс хойш гэрэл асах хүртэл
  uint16_t rt;       // реакц (hit үед), миссэд 0
  uint16_t wrong;    // энэ алхамд гарсан буруу даралт
  uint8_t  res;      // 1 = hit, 0 = miss
};

struct PressRec {
  uint16_t step;
  uint32_t t;        // үе эхэлснээс хойш
  uint16_t rt;       // гэрэл ассанаас хойш (gap фазад 0)
  uint16_t hold;     // дарж барьсан хугацаа
  uint8_t  btn;
  uint8_t  ok;       // 1 = зорилтот товч
  uint8_t  ph;       // 0 = step, 1 = gap/countdown
};

game::State  st = game::ST_IDLE;
game::Config cfg;

uint16_t seqMask[MAX_STEPS];
uint16_t seqLen   = 0;
uint16_t stepIdx  = 0;
uint16_t curMask  = 0;

uint32_t sid        = 0;
bool     offlineRun = false;
uint32_t sessionT0  = 0;
uint32_t stepTOn    = 0;
uint32_t phaseUntil = 0;
uint32_t totalMs    = 0;
const char* finReason = "completed";

StepRec  stepRec[MAX_STEPS];
uint16_t stepRecN = 0;
PressRec pressRec[MAX_PRESSES];
uint16_t pressRecN = 0;
bool     pressOverflow = false;

// Товч тус бүрийн "одоо дарагдаж байгаа" бүртгэлийн индекс (-1 = байхгүй)
int16_t  openPress[BTN_COUNT];

uint16_t wrongStep  = 0;   // тухайн алхмын буруу даралт
uint16_t wrongTotal = 0;
bool     counted[BTN_COUNT];

bool     pending = false;  // report илгээгдээгүй байна

void (*progressCb)(uint16_t, uint16_t, uint16_t, bool) = nullptr;

const char* ST_NAMES[] = {
  "idle", "armed", "countdown", "running", "running", "running", "report"
};

inline uint16_t clamp16(uint32_t v) { return (v > 65535u) ? 65535u : (uint16_t)v; }

void resetStepMetrics() {
  wrongStep = 0;
  for (uint8_t i = 0; i < BTN_COUNT; i++) counted[i] = false;
}

void resetRecords() {
  stepRecN      = 0;
  pressRecN     = 0;
  pressOverflow = false;
  wrongTotal    = 0;
  totalMs       = 0;
  for (uint8_t i = 0; i < BTN_COUNT; i++) openPress[i] = -1;
}

void recPress(uint8_t btn, bool ok, uint8_t ph, uint32_t rt, uint32_t t) {
  if (pressRecN >= MAX_PRESSES) { pressOverflow = true; return; }
  PressRec& p = pressRec[pressRecN];
  p.step = stepIdx;
  p.t    = t;
  p.rt   = clamp16(rt);
  p.hold = 0;
  p.btn  = btn;
  p.ok   = ok ? 1 : 0;
  p.ph   = ph;
  openPress[btn] = (int16_t)pressRecN;
  pressRecN++;
}

void closePress(uint8_t btn, uint32_t now) {
  int16_t ix = openPress[btn];
  if (ix < 0) return;
  pressRec[ix].hold = clamp16(now - io::downAt(btn));
  openPress[btn] = -1;
}

void recStep(uint16_t mask, uint32_t tOn, uint32_t rt, uint16_t wrong, bool hit) {
  if (stepRecN >= MAX_STEPS) return;
  StepRec& s = stepRec[stepRecN++];
  s.mask  = mask;
  s.tOn   = tOn;
  s.rt    = clamp16(rt);
  s.wrong = wrong;
  s.res   = hit ? 1 : 0;
}

void beginStep(uint16_t idx) {
  stepIdx = idx;
  curMask = seqMask[idx];
  resetStepMetrics();
  // ДУУ горимд реле татахгүй — дохиог веб тал дуугаар өгнө
  io::relaysApplyMask(cfg.lights ? curMask : 0);
  stepTOn = millis();
  st = game::ST_STEP_ON;
#if PROGRESS_PUSH
  if (progressCb) progressCb(stepIdx, seqLen, curMask, cfg.lights);
#endif
}

void finishSession(const char* reason) {
  io::relaysAllOff();
  totalMs   = millis() - sessionT0;
  finReason = reason;
  pending   = true;
  st        = game::ST_REPORT;
}

void nextStepOrFinish() {
  if (stepIdx + 1 >= seqLen) {
    finishSession(finReason);
  } else {
    stepIdx++;
    phaseUntil = millis() + cfg.gapMs;
    st = game::ST_GAP;
  }
}

}  // namespace

namespace game {

void begin() {
  resetRecords();
  st = ST_IDLE;
}

bool configure(const Config& c, const uint16_t* masks, uint16_t count) {
  if (count == 0) return false;
  if (count > MAX_STEPS) count = MAX_STEPS;
  cfg = c;
  for (uint16_t i = 0; i < count; i++) seqMask[i] = masks[i] & ALL_MASK;
  seqLen  = count;
  stepIdx = 0;
  io::relaysAllOff();
  st = ST_ARMED;
  return true;
}

bool configureOffline(const Config& c, uint16_t steps) {
  uint16_t n = seq::generate(seqMask, steps, (seq::Mode)c.mode, (seq::Limb)c.limb);
  if (n == 0) return false;
  cfg     = c;
  seqLen  = n;
  stepIdx = 0;
  io::relaysAllOff();
  st = ST_ARMED;
  return true;
}

bool start(uint32_t sessionIdIn, bool offline) {
  if (seqLen == 0) return false;
  if (pending) return false;        // өмнөх report илгээгдээгүй байна
  sid        = sessionIdIn;
  offlineRun = offline;
  stepIdx    = 0;
  finReason  = "completed";
  resetRecords();
  resetStepMetrics();
  io::relaysAllOff();
  sessionT0  = millis();
  phaseUntil = sessionT0 + cfg.countdownMs;
  st         = ST_COUNTDOWN;
  return true;
}

void stop(const char* reason) {
  if (st >= ST_COUNTDOWN && st <= ST_GAP) {
    finishSession(reason ? reason : "aborted");
  } else if (pending) {
    // Илгээгээгүй тайлан байна — төлөвийг хөндөхгүй, эхлээд upload хийнэ
    return;
  } else {
    io::relaysAllOff();
    st = (seqLen > 0) ? ST_ARMED : ST_IDLE;
  }
}

void tick(const bool* pressedEvt, const bool* releasedEvt) {
  uint32_t now = millis();

  // Суллалтыг БҮХ төлөвт бүртгэнэ (барьсан хугацаа)
  for (uint8_t i = 0; i < BTN_COUNT; i++) {
    if (releasedEvt[i]) closePress(i, now);
  }

  switch (st) {

    // ---------------- 3-2-1 ----------------
    case ST_COUNTDOWN:
      for (uint8_t i = 0; i < BTN_COUNT; i++) {
        if (pressedEvt[i]) {           // эрт дарсан
          wrongTotal++;
          recPress(i, false, 1, 0, now - sessionT0);
        }
      }
      if ((int32_t)(now - phaseUntil) >= 0) {
        phaseUntil = now;              // эхний алхам шууд асна (завсаргүй)
        st = ST_GAP;
      }
      break;

    // ---------------- Завсар ----------------
    case ST_GAP:
      for (uint8_t i = 0; i < BTN_COUNT; i++) {
        if (pressedEvt[i]) {
          wrongTotal++;
          recPress(i, false, 1, 0, now - sessionT0);
        }
      }
      if ((int32_t)(now - phaseUntil) >= 0) beginStep(stepIdx);
      break;

    // ---------------- Гэрэл асаалттай ----------------
    case ST_STEP_ON: {
      for (uint8_t i = 0; i < BTN_COUNT; i++) {
        if (!pressedEvt[i]) continue;
        bool     isTarget = (curMask >> i) & 0x01;
        uint32_t tRel     = now - stepTOn;

        if (isTarget) {
          if (!counted[i]) counted[i] = true;
        } else {
          wrongStep++;
          wrongTotal++;
        }
        recPress(i, isTarget, 0, tRel, now - sessionT0);
      }

      // Зорилтот БҮХ товч НЭГЭН ЗЭРЭГ дарагдсан эсэх
      if ((io::downMask() & curMask) == curMask) {
        uint32_t rt = now - stepTOn;
        io::relaysAllOff();
        recStep(curMask, stepTOn - sessionT0, rt, wrongStep, true);
        if (cfg.requireRelease) {
          phaseUntil = now + RELEASE_TIMEOUT_MS;
          st = ST_RELEASE_WAIT;
        } else {
          nextStepOrFinish();
        }
        break;
      }

      // Хугацаа хэтэрсэн (timeoutMs > 0 үед л)
      if (cfg.timeoutMs > 0 && (now - stepTOn) > cfg.timeoutMs) {
        io::relaysAllOff();
        recStep(curMask, stepTOn - sessionT0, 0, wrongStep, false);
        nextStepOrFinish();
      }
      break;
    }

    // ---------------- Товч суллахыг хүлээх ----------------
    case ST_RELEASE_WAIT: {
      // Шинэ даралт ч бүртгэгдсээр байна (хугацааны лог бүрэн байхын тулд)
      for (uint8_t i = 0; i < BTN_COUNT; i++) {
        if (pressedEvt[i]) recPress(i, (curMask >> i) & 0x01, 0, now - stepTOn, now - sessionT0);
      }
      bool allReleased = ((io::downMask() & curMask) == 0);
      bool timedOut    = ((int32_t)(now - phaseUntil) >= 0);
      if (allReleased || timedOut) {
        if (timedOut) {
          // Барьсаар байгаа товчны hold-ыг хязгаараар хаана
          for (uint8_t i = 0; i < BTN_COUNT; i++) {
            if (((curMask >> i) & 0x01) && openPress[i] >= 0) {
              pressRec[openPress[i]].hold = clamp16(now - io::downAt(i));
              openPress[i] = -1;
            }
          }
        }
        nextStepOrFinish();
      }
      break;
    }

    // ---------------- Тоглоомгүй ----------------
    default:
      break;
  }
}

State state()       { return st; }
const char* stateName() { return ST_NAMES[st]; }
uint16_t stepIndex() { return stepIdx; }
uint16_t stepCount() { return seqLen; }
uint32_t sessionId() { return sid; }
bool isOffline()     { return offlineRun; }
bool isRunning()     { return st >= ST_COUNTDOWN && st <= ST_GAP; }
bool reportPending() { return pending; }

void onProgress(void (*cb)(uint16_t, uint16_t, uint16_t, bool)) { progressCb = cb; }

void reportSent() {
  pending = false;
  st = (seqLen > 0) ? ST_ARMED : ST_IDLE;
}

// ===========================================================================
//  REPORT — нэг удаагийн upload
//  Талбарууд ПОЗИЦООР (JSON-г багасгахын тулд):
//    steps[]   = [mask, tOn, rt, wrong, res]        res: 1=hit 0=miss
//    presses[] = [step, btn, ok, ph, rt, hold, t]   ph: 0=step 1=gap
// ===========================================================================
String buildReport(const String& deviceId, time_t epochNow, const String& rid) {
  String o;
  // ~30 байт/алхам + ~34 байт/даралт + толгой
  o.reserve((size_t)stepRecN * 32 + (size_t)pressRecN * 36 + 400);

  o += F("{\"t\":\"report\",\"rid\":\"");
  o += rid;
  o += F("\",\"dev\":\"");
  o += deviceId;
  o += F("\",\"sid\":");          o += sid;
  o += F(",\"src\":\"");          o += (offlineRun ? F("offline") : F("online"));
  o += F("\",\"fin\":\"");        o += finReason;
  o += F("\",\"ts\":");           o += (uint32_t)epochNow;
  o += F(",\"lv\":");             o += cfg.level;
  o += F(",\"mode\":");           o += cfg.mode;
  o += F(",\"limb\":");           o += cfg.limb;
  o += F(",\"cue\":\"");          o += (cfg.lights ? F("light") : F("sound"));
  o += F("\",\"player\":");       o += cfg.playerId;
  o += F(",\"n\":");              o += seqLen;
  o += F(",\"done\":");           o += stepRecN;
  o += F(",\"totalMs\":");        o += totalMs;
  o += F(",\"cdMs\":");           o += cfg.countdownMs;
  o += F(",\"gapMs\":");          o += cfg.gapMs;
  o += F(",\"toMs\":");           o += cfg.timeoutMs;
  o += F(",\"wrong\":");          o += wrongTotal;
  o += F(",\"ovf\":");            o += (pressOverflow ? 1 : 0);

  o += F(",\"steps\":[");
  for (uint16_t i = 0; i < stepRecN; i++) {
    const StepRec& s = stepRec[i];
    if (i) o += ',';
    o += '['; o += s.mask;
    o += ','; o += s.tOn;
    o += ','; o += s.rt;
    o += ','; o += s.wrong;
    o += ','; o += s.res;
    o += ']';
  }
  o += F("],\"presses\":[");
  for (uint16_t i = 0; i < pressRecN; i++) {
    const PressRec& p = pressRec[i];
    if (i) o += ',';
    o += '['; o += p.step;
    o += ','; o += p.btn;
    o += ','; o += p.ok;
    o += ','; o += p.ph;
    o += ','; o += p.rt;
    o += ','; o += p.hold;
    o += ','; o += p.t;
    o += ']';
  }
  o += F("]}");
  return o;
}

}  // namespace game
