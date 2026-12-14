#include "seq.h"
#include "config.h"
#include <esp_system.h>

namespace {

// Хоёр битийн бүх хослолыг бүлэг дотор үүсгэнэ
void addPairsWithin(uint16_t* pool, uint8_t& n, uint8_t cap,
                    uint8_t first, uint8_t count) {
  for (uint8_t a = 0; a < count; a++) {
    for (uint8_t b = a + 1; b < count; b++) {
      if (n >= cap) return;
      pool[n++] = (uint16_t)((1u << (first + a)) | (1u << (first + b)));
    }
  }
}

// Нэг гар + нэг хөл
void addCrossPairs(uint16_t* pool, uint8_t& n, uint8_t cap) {
  for (uint8_t h = 0; h < HAND_COUNT; h++) {
    for (uint8_t f = 0; f < FOOT_COUNT; f++) {
      if (n >= cap) return;
      pool[n++] = (uint16_t)((1u << (HAND_FIRST + h)) | (1u << (FOOT_FIRST + f)));
    }
  }
}

void addSingles(uint16_t* pool, uint8_t& n, uint8_t cap,
                uint8_t first, uint8_t count) {
  for (uint8_t i = 0; i < count; i++) {
    if (n >= cap) return;
    pool[n++] = (uint16_t)(1u << (first + i));
  }
}

}  // namespace

namespace seq {

uint8_t popcount(uint16_t mask) {
  uint8_t c = 0;
  while (mask) { c += (mask & 1u); mask >>= 1; }
  return c;
}

uint16_t generate(uint16_t* out, uint16_t steps, Mode mode, Limb limb) {
  // Дээд хэмжээ: 8 single + 6+6 group pair + 16 cross = 36
  uint16_t pool[40];
  uint8_t  n = 0;
  const uint8_t cap = sizeof(pool) / sizeof(pool[0]);

  const bool wantSingle = (mode == M_SINGLE || mode == M_MIXED);
  const bool wantPair   = (mode == M_PAIR   || mode == M_MIXED);

  if (wantSingle) {
    if (limb == L_HAND || limb == L_BOTH) addSingles(pool, n, cap, HAND_FIRST, HAND_COUNT);
    if (limb == L_FOOT || limb == L_BOTH) addSingles(pool, n, cap, FOOT_FIRST, FOOT_COUNT);
  }
  if (wantPair) {
    if (limb == L_HAND || limb == L_BOTH) addPairsWithin(pool, n, cap, HAND_FIRST, HAND_COUNT);
    if (limb == L_FOOT || limb == L_BOTH) addPairsWithin(pool, n, cap, FOOT_FIRST, FOOT_COUNT);
    // Хосолсон үед гар+хөл хосыг бас оруулна
    if (limb == L_BOTH) addCrossPairs(pool, n, cap);
  }
  if (n == 0) return 0;

  if (steps > MAX_STEPS) steps = MAX_STEPS;

  uint16_t prev = 0;
  for (uint16_t i = 0; i < steps; i++) {
    uint16_t pick = pool[esp_random() % n];
    // Дараалсан хоёр ижил алхмыг зайлсхийнэ (пулд 2+ хувилбар байвал)
    if (n > 1) {
      uint8_t guard = 0;
      while (pick == prev && guard++ < 8) pick = pool[esp_random() % n];
    }
    out[i] = pick;
    prev   = pick;
  }
  return steps;
}

}  // namespace seq
