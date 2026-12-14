// ===========================================================================
//  Товчны дуу
//
//  Гэрэл асахад харгалзах товчны дууг тоглуулна (8 товч: 4 гар + 4 хөл).
//
//  БОДИТ ФАЙЛ ТАВИХ:  public/audio/  дотор дараах нэрээр хийнэ:
//      ГАР :  btn1.mp3  btn2.mp3  btn3.mp3  btn4.mp3
//      ХӨЛ :  btn5.mp3  btn6.mp3  btn7.mp3  btn8.mp3
//  (.mp3, .wav, .ogg аль нь ч болно — доорх EXTS жагсаалтаас хайна)
//
//  Файл байхгүй бол PLACEHOLDER болгож WebAudio-гоор товч тус бүрд
//  өөр өндөртэй богино дохио үүсгэж тоглуулна. Гарын дөрөв өндөр,
//  хөлийн дөрөв нэг октав доогуур — хүүхэд чихээрээ ялгаж чадна.
// ===========================================================================

const EXTS = ['mp3', 'wav', 'ogg'];

const BTN_COUNT = 8;

/**
 * Товч бүрийн placeholder дууны өндөр (Гц).
 * Гар: до-ми-соль-до (5-р октав). Хөл: мөн аялгуу, нэг октав доогуур —
 * ингэснээр дуугаар дохиолох үед гар/хөлийг сонсгол дээр нь ялгана.
 */
const TONE_HZ = [
  523.25, 659.25, 783.99, 1046.50,   // ГАР 1-4
  261.63, 329.63, 392.00,  523.25,   // ХӨЛ 1-4
];

const buffers = new Array(BTN_COUNT).fill(null);   // <audio> элемент эсвэл null
let ctx = null;                             // WebAudio (placeholder-т)
let unlocked = false;
let loaded = false;

export const audioState = {
  enabled: true,
  /** аль товчид бодит файл олдсон бэ */
  files: new Array(BTN_COUNT).fill(false),
};

/** Файл байгаа эсэхийг шалгаад <audio> элемент бэлдэнэ */
function probe(i) {
  return new Promise((resolve) => {
    let ext = 0;
    const tryNext = () => {
      if (ext >= EXTS.length) return resolve(null);
      const a = new Audio(`audio/btn${i + 1}.${EXTS[ext++]}`);
      a.preload = 'auto';
      a.addEventListener('canplaythrough', () => resolve(a), { once: true });
      a.addEventListener('error', tryNext, { once: true });
    };
    tryNext();
  });
}

/** Дууны файлуудыг нэг удаа шалгана (байхгүй бол placeholder руу шилжинэ) */
export async function initAudio() {
  if (loaded) return audioState;
  loaded = true;
  const idx = Array.from({ length: BTN_COUNT }, (_, i) => i);
  const found = await Promise.all(idx.map(probe));
  found.forEach((a, i) => {
    buffers[i] = a;
    audioState.files[i] = !!a;
  });
  return audioState;
}

/**
 * Хөтөч хэрэглэгчийн үйлдэлгүйгээр дуу тоглуулахыг хориглодог тул
 * «Тоглолт эхлүүлэх» дархад үүнийг дуудна.
 */
export function unlockAudio() {
  if (unlocked) return;
  unlocked = true;
  try {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
  } catch { /* WebAudio байхгүй бол алгасна */ }
  // <audio> элементүүдийг чимээгүйгээр нэг удаа "хөдөлгөж" зөвшөөрөл авна
  for (const a of buffers) {
    if (!a) continue;
    const v = a.volume;
    a.volume = 0;
    a.play().then(() => { a.pause(); a.currentTime = 0; a.volume = v; }).catch(() => { a.volume = v; });
  }
}

/** PLACEHOLDER: богино дохио үүсгэнэ */
function beep(i) {
  if (!ctx) return;
  const t = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.value = TONE_HZ[i] || TONE_HZ[i % TONE_HZ.length];
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(0.28, t + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + 0.24);
}

/** Нэг товчны дууг тоглуулах (0..7: 0-3 = гар, 4-7 = хөл) */
export function playButton(i) {
  if (!audioState.enabled || i < 0 || i >= BTN_COUNT) return;
  const a = buffers[i];
  if (a) {
    try { a.currentTime = 0; a.play().catch(() => beep(i)); return; } catch { /* доош унана */ }
  }
  beep(i);
}

/** Нэг алхмын бүх зорилтот товчны дууг тоглуулах */
export function playTargets(targets = []) {
  if (!audioState.enabled) return;
  // хос үед хоёр дууг бага зэрэг зөрүүлж тоглуулна
  targets.forEach((b, k) => setTimeout(() => playButton(b), k * 140));
}
