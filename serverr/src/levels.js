// ===========================================================================
//  Түвшин, мөч (гар/хөл), дарааллын үүсгэгч
//
//  Товч/реле 0..7.  Алхам бүрийг 8 битийн маскаар илэрхийлнэ:
//    bit0..bit3 = ГАР 1-4      (гараар дарах товч)
//    bit4..bit7 = ХӨЛ 1-4      (хөлөөр дарах товч)
//
//  ж: ГАР 1        -> 0b00000001 = 1
//     ХӨЛ 1        -> 0b00010000 = 16
//     ГАР 2 + ХӨЛ 3 -> 0b01000010 = 66
//
//  Firmware дотор яг ижил дарааллаар (firmware/src/config.h).
// ===========================================================================

export const BUTTON_COUNT = 8;

export const HAND_FIRST = 0;
export const HAND_COUNT = 4;
export const FOOT_FIRST = 4;
export const FOOT_COUNT = 4;

export const HAND_MASK = 0b00001111;
export const FOOT_MASK = 0b11110000;
export const ALL_MASK  = 0b11111111;

/** Тухайн мөчийн товчны индексүүд. */
const idxOf = (first, count) => Array.from({ length: count }, (_, i) => first + i);
export const HAND_BUTTONS = idxOf(HAND_FIRST, HAND_COUNT);   // [0,1,2,3]
export const FOOT_BUTTONS = idxOf(FOOT_FIRST, FOOT_COUNT);   // [4,5,6,7]

/** Товч гар уу хөл үү. */
export const limbOfButton = (b) => (b >= FOOT_FIRST ? 'foot' : 'hand');

// ---------------------------------------------------------------------------
//  Мөч (хөл / гар / хосолсон)
// ---------------------------------------------------------------------------
export const LIMBS = {
  hand: { id: 'hand', label: 'Гараар',    short: 'Гар',      desc: 'Зөвхөн дээд 4 товч.' },
  foot: { id: 'foot', label: 'Хөлөөр',    short: 'Хөл',      desc: 'Зөвхөн доод 4 товч.' },
  both: { id: 'both', label: 'Хосолсон',  short: 'Хос мөч',  desc: 'Гар ба хөл холилдоно.' },
};

const buttonsForLimb = (limb) => {
  if (limb === 'hand') return HAND_BUTTONS;
  if (limb === 'foot') return FOOT_BUTTONS;
  return [...HAND_BUTTONS, ...FOOT_BUTTONS];
};

const pairsWithin = (btns) => {
  const out = [];
  for (let a = 0; a < btns.length; a++) {
    for (let b = a + 1; b < btns.length; b++) out.push((1 << btns[a]) | (1 << btns[b]));
  }
  return out;
};

/** Нэг гар + нэг хөл (зөвхөн "хосолсон" мөчид). */
const crossPairs = () => {
  const out = [];
  for (const h of HAND_BUTTONS) for (const f of FOOT_BUTTONS) out.push((1 << h) | (1 << f));
  return out;
};

/** Нэг товчийн бүх хувилбар. */
export const singlesFor = (limb) => buttonsForLimb(limb).map((b) => 1 << b);

/** Хоёр товчийн бүх хувилбар. */
export const pairsFor = (limb) => {
  if (limb === 'hand') return pairsWithin(HAND_BUTTONS);
  if (limb === 'foot') return pairsWithin(FOOT_BUTTONS);
  // Хосолсон: гарын хос + хөлийн хос + гар/хөл хос
  return [...pairsWithin(HAND_BUTTONS), ...pairsWithin(FOOT_BUTTONS), ...crossPairs()];
};

// ---------------------------------------------------------------------------
//  Түвшин
// ---------------------------------------------------------------------------
export const LEVELS = {
  1: {
    id: 1,
    name: 'Түвшин 1',
    short: '1. Нэг нэгээр',
    desc: '40 удаа. Нэг гэрэл асна, түүнийг нь дарна.',
    mode: 'single',
    steps: 40,
    gapMs: 400,
    timeoutMs: 0,
  },
  2: {
    id: 2,
    name: 'Түвшин 2',
    short: '2. Хос хосоор',
    desc: '10 удаа. Хоёр гэрэл зэрэг асна, хоёуланг нь зэрэг дарна.',
    mode: 'pair',
    steps: 10,
    gapMs: 500,
    timeoutMs: 0,
  },
  3: {
    id: 3,
    name: 'Түвшин 3',
    short: '3. Холимог',
    desc: '20 удаа. Нэг ба хоёр гэрэл ээлжлэн асна.',
    mode: 'mixed',
    steps: 20,
    gapMs: 450,
    timeoutMs: 0,
  },
};

export const MODES = {
  single: { label: 'Нэг нэгээр',      pool: (limb) => singlesFor(limb) },
  pair:   { label: 'Хос хосоор',      pool: (limb) => pairsFor(limb) },
  mixed:  { label: 'Холимог (1 ба 2)', pool: (limb) => [...singlesFor(limb), ...pairsFor(limb)] },
};

export const PATTERNS = {
  random: 'Санамсаргүй',
  rotate: 'Дараалсан (эргэлт)',
  custom: 'Гараар оруулсан',
};

// Firmware-т тоогоор дамжуулна (ArduinoJson дээр мөрөөс хялбар)
export const MODE_CODE = { single: 0, pair: 1, mixed: 2 };
export const LIMB_CODE = { hand: 0, foot: 1, both: 2 };

// ---------------------------------------------------------------------------
//  Маск туслахууд
// ---------------------------------------------------------------------------
export const maskToButtons = (mask) => {
  const out = [];
  for (let i = 0; i < BUTTON_COUNT; i++) if ((mask >> i) & 1) out.push(i);
  return out;
};

export const buttonsToMask = (btns) => btns.reduce((m, b) => m | (1 << b), 0);

/** "Г1+Х3" хэлбэрийн шошго. */
export const btnName = (b) =>
  b >= FOOT_FIRST ? `Х${b - FOOT_FIRST + 1}` : `Г${b - HAND_FIRST + 1}`;

export const maskLabel = (mask) => maskToButtons(mask).map(btnName).join('+');

/** Маск аль мөчийг хамарч байна: 'hand' | 'foot' | 'both'. */
export const maskLimb = (mask) => {
  const h = (mask & HAND_MASK) !== 0;
  const f = (mask & FOOT_MASK) !== 0;
  if (h && f) return 'both';
  return f ? 'foot' : 'hand';
};

// ---------------------------------------------------------------------------
//  Гараар оруулсан дараалал
//
//  Бичлэг:  алхмуудыг  |  ;  эсвэл шинэ мөрөөр
//           нэг алхмын товчнуудыг  +  ,  эсвэл зайгаар
//  Товчийг  Г1..Г4 / Х1..Х4  (эсвэл H1..H4 / F1..F4) гэж бичнэ.
//    ж: "Г1 | Х2 | Г3+Х1 | Г2,Г4"
//  Зөвхөн тоо бичвэл 1..8 = ГАР 1-4, ХӨЛ 1-4 дарааллаар.
// ---------------------------------------------------------------------------
function parseButtonToken(tok, stepNo) {
  const t = String(tok).trim().toUpperCase();

  // Г1 / H1 / Х1 / F1   (кирилл Г/Х ба латин H/X/F хоёуланг нь хүлээж авна)
  const m = t.match(/^([ГHХXF])\s*([1-4])$/u) || t.match(/^([A-ZА-яӨҮ])\s*([1-4])$/u);
  if (m) {
    const letter = m[1];
    const n = Number(m[2]);
    // Кирилл Х (U+0425), латин X, F = хөл;  Кирилл Г (U+0413), латин H = гар
    if (letter === 'Х' || letter === 'X' || letter === 'F') return FOOT_FIRST + n - 1;
    if (letter === 'Г' || letter === 'H') return HAND_FIRST + n - 1;
    throw new Error(`${stepNo}-р алхам: "${tok}" танихгүй (Г1-Г4 эсвэл Х1-Х4)`);
  }

  // Зүгээр тоо: 1..8
  const n = Number(t);
  if (Number.isInteger(n) && n >= 1 && n <= BUTTON_COUNT) return n - 1;

  throw new Error(`${stepNo}-р алхам: "${tok}" буруу байна (Г1-Г4, Х1-Х4 эсвэл 1-8)`);
}

export function parseCustomSequence(text) {
  if (!text || !text.trim()) throw new Error('Дараалал хоосон байна');
  const steps = text.split(/[|;\n\r]+/).map((s) => s.trim()).filter(Boolean);
  if (!steps.length) throw new Error('Дараалал хоосон байна');

  return steps.map((chunk, i) => {
    const parts = chunk.split(/[+,\s]+/).map((s) => s.trim()).filter(Boolean);
    const btns = [];
    for (const p of parts) {
      const idx = parseButtonToken(p, i + 1);
      if (!btns.includes(idx)) btns.push(idx);
    }
    if (!btns.length) throw new Error(`${i + 1}-р алхам хоосон байна`);
    if (btns.length > 2) throw new Error(`${i + 1}-р алхамд 2-оос олон товч байж болохгүй`);
    return buttonsToMask(btns);
  });
}

// ---------------------------------------------------------------------------
//  Дараалал үүсгэх
// ---------------------------------------------------------------------------
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

export function generateSequence({
  mode = 'single',
  limb = 'hand',
  steps = 40,
  pattern = 'random',
  customSeq = '',
  mixPairRatio = 0.5,
  allowRepeat = false,
}) {
  if (pattern === 'custom') return parseCustomSequence(customSeq);

  const modeDef = MODES[mode];
  if (!modeDef) throw new Error(`Танихгүй горим: ${mode}`);
  if (!LIMBS[limb]) throw new Error(`Танихгүй мөч: ${limb}`);

  const n = Math.max(1, Math.min(200, Number(steps) || 1));
  const out = [];

  if (pattern === 'rotate') {
    const pool = modeDef.pool(limb);
    for (let i = 0; i < n; i++) out.push(pool[i % pool.length]);
    return out;
  }

  const singles = singlesFor(limb);
  const pairs = pairsFor(limb);

  for (let i = 0; i < n; i++) {
    let pool;
    if (mode === 'mixed') pool = Math.random() < mixPairRatio ? pairs : singles;
    else pool = modeDef.pool(limb);

    let m = pick(pool);
    if (!allowRepeat && out.length && pool.length > 1) {
      let guard = 0;
      while (m === out[out.length - 1] && guard++ < 20) m = pick(pool);
    }
    out.push(m);
  }
  return out;
}

// ---------------------------------------------------------------------------
//  Тохиргоог шалгаж, хэвийн болгох
// ---------------------------------------------------------------------------
export function normalizeConfig(body = {}) {
  const level = Number(body.level) || 1;
  const base = LEVELS[level] || LEVELS[1];

  const mode = MODES[body.mode] ? body.mode : base.mode;
  const limb = LIMBS[body.limb] ? body.limb : 'hand';
  const pattern = PATTERNS[body.pattern] ? body.pattern : 'random';

  let steps = body.steps === undefined || body.steps === null || body.steps === ''
    ? base.steps
    : Number(body.steps);
  if (!Number.isFinite(steps)) steps = base.steps;
  steps = Math.max(1, Math.min(200, Math.round(steps)));

  const gapMs = Math.max(0, Math.min(5000, Number(body.gapMs ?? base.gapMs) || 0));
  const timeoutMs = Math.max(0, Math.min(60000, Number(body.timeoutMs ?? base.timeoutMs) || 0));
  const countdownMs = Math.max(0, Math.min(10000, Number(body.countdownMs ?? 3000) || 0));
  // Дохионы төрөл: 'light' = реле асна, 'sound' = реле асахгүй, веб дуу тоглуулна
  const cueMode = body.cueMode === 'sound' ? 'sound' : 'light';
  const mixPairRatio = Math.max(0, Math.min(1, Number(body.mixPairRatio ?? 0.5)));

  const seq = generateSequence({ mode, limb, steps, pattern, customSeq: body.customSeq || '', mixPairRatio });

  return {
    level,
    mode,
    limb,
    pattern,
    steps: seq.length,       // custom үед бодит урт
    gapMs,
    timeoutMs,
    countdownMs,
    cueMode,
    mixPairRatio,
    customSeq: body.customSeq || '',
    seq,
  };
}
