// ===========================================================================
//  Нийтлэг туслах хэрэгслүүд: DOM, API, эвент bus, форматлагч
//
//  Товчны индекс (дотоод, маск, DB, протокол):
//      0..3 = ГАР 1-4      4..7 = ХӨЛ 1-4
//  Хэрэглэгчид ҮРГЭЛЖ "Г1…Г4" / "Х1…Х4" гэж харагдана.
// ===========================================================================

export const $  = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// ------------------------------------------------------------------- state
export const state = {
  user: null,           // { id, name, role }
  players: [],
  levels: [],
  limbs: [],
  modes: {},
  patterns: {},
  devices: [],          // багшийн холбосон төхөөрөмжүүд
  deviceId: null,       // одоо ашиглаж байгаа НЭГ төхөөрөмж
  prepared: null,
  activeSession: null,
};

export const device = () => state.devices.find((d) => d.deviceId === state.deviceId) || null;

// --------------------------------------------------------------- эвент bus
const target = new EventTarget();
export const bus = {
  on: (type, fn) => target.addEventListener(type, (e) => fn(e.detail)),
  emit: (type, detail) => target.dispatchEvent(new CustomEvent(type, { detail })),
};

// -------------------------------------------------------------------- API
async function req(method, path, body) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  // Нэвтрэлт дууссан бол нэвтрэх хуудас руу
  if (res.status === 401 && !path.startsWith('/auth')) {
    location.href = 'login.html';
    throw new Error('Нэвтрэлт дууссан');
  }
  let data;
  try { data = await res.json(); } catch { data = {}; }
  if (!res.ok || data.ok === false) throw new Error(data.error || `Алдаа (${res.status})`);
  return data;
}
export const api = {
  get:   (p)    => req('GET', p),
  post:  (p, b) => req('POST', p, b),
  patch: (p, b) => req('PATCH', p, b),
  del:   (p)    => req('DELETE', p),
};

// ------------------------------------------------------------------ toast
let toastTimer;
export function toast(msg, kind = '') {
  const el = $('#toast');
  if (!el) { console.log('[toast]', msg); return; }
  el.textContent = msg;
  el.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast'; }, 3600);
}

// ------------------------------------------------------------- форматлагч
export const fmtMs = (v) => (v == null || !isFinite(v) ? '–' : `${Math.round(v)}`);

/**
 * Хугацааг СЕКУНДЭЭР харуулна. 6 настай хүүхэд ч, 70 настай хүн ч
 * «0.42 секунд» гэдгийг «420 мс»-ээс хурдан ойлгоно. Миллисекунд нь
 * зөвхөн татаж авах CSV файлд үлдэнэ.
 */
export const fmtS = (ms) => (ms == null || !isFinite(ms) ? '–' : `${(ms / 1000).toFixed(2)}с`);
export const fmtSBare = (ms) => (ms == null || !isFinite(ms) ? '–' : (ms / 1000).toFixed(2));
export const fmtSec = (ms) => (ms == null ? '–' : `${(ms / 1000).toFixed(1)}с`);
export const fmtPct = (v) => (v == null ? '–' : `${(v * 100).toFixed(0)}%`);
export const fmtDate = (s) => (s ? String(s).replace('T', ' ').slice(0, 16) : '–');
export const esc = (s) =>
  String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// --------------------------------------------------------------- товч, маск
export const BTN_COUNT  = 8;
export const HAND_COUNT = 4;
export const FOOT_FIRST = 4;

export const maskToButtons = (mask) =>
  Array.from({ length: BTN_COUNT }, (_, i) => i).filter((i) => (mask >> i) & 1);

export const isFoot = (i) => i >= FOOT_FIRST;
/** Товчны дэлгэцийн нэр: Г1…Г4 / Х1…Х4 */
export const btnLabel = (i) => (isFoot(i) ? `Х${i - FOOT_FIRST + 1}` : `Г${i + 1}`);
export const btnsLabel = (arr) => arr.map(btnLabel).join(' + ');
export const maskLabel = (mask) => btnsLabel(maskToButtons(mask));

/** Өнгө нь мөч дотроо 1-4 — гар, хөл ижил дөрвөн өнгө хуваалцана. */
export const padColorIndex = (i) => (i % HAND_COUNT) + 1;

/** Товчийг өнгөт тэмдэг болгон харуулна (өнгө нь самбарынхтай ижил). */
export const padChip = (i) =>
  `<span class="padchip" data-pad="${padColorIndex(i)}" data-limb="${isFoot(i) ? 'foot' : 'hand'}">${btnLabel(i)}</span>`;
export const padChips = (arr) => (arr && arr.length ? arr.map(padChip).join('') : '–');

// -------------------------------------------------------------- шошгонууд
export const MODE_LABEL = { single: 'Нэг нэгээр', pair: 'Хос хосоор', mixed: 'Холимог' };
export const LEVEL_NAME = { 1: 'Нэг нэгээр', 2: 'Хос хосоор', 3: 'Холимог' };
export const levelLabel = (n) => `${n}. ${LEVEL_NAME[n] || ''}`.trim();

export const LIMB_LABEL = { hand: 'Гараар', foot: 'Хөлөөр', both: 'Хосолсон' };
export const LIMB_SHORT = { hand: 'Гар', foot: 'Хөл', both: 'Хос мөч' };
export const limbLabel = (l) => LIMB_LABEL[l] || l || '–';

export const SOURCE_LABEL = { online: 'Онлайн', offline: 'Офлайн' };

export function fillSelect(sel, items, { value = 'id', label = 'name', placeholder = null, keep = true } = {}) {
  const prev = sel.value;
  sel.innerHTML = '';
  if (placeholder !== null) {
    const o = document.createElement('option');
    o.value = '';
    o.textContent = placeholder;
    sel.appendChild(o);
  }
  for (const it of items) {
    const o = document.createElement('option');
    o.value = it[value];
    o.textContent = it[label];
    sel.appendChild(o);
  }
  if (keep && prev && [...sel.options].some((o) => o.value === prev)) sel.value = prev;
}

// ------------------------------------------------------------------ нэвтрэлт
export async function requireUser(role = null) {
  const j = await api.get('/auth/me');
  if (!j.user) { location.href = 'login.html'; throw new Error('Нэвтрээгүй'); }
  if (role && j.user.role !== role) {
    location.href = j.user.role === 'student' ? 'student.html' : 'index.html';
    throw new Error('Буруу хуудас');
  }
  state.user = j.user;
  return j.user;
}

export async function logout() {
  try { await api.post('/auth/logout', {}); } catch { /* noop */ }
  location.href = 'login.html';
}
