// ===========================================================================
//  НЭВТРЭЛТ
//    * Багш   — и-мэйл + нууц үг
//    * Суралцагч — багшийн өгсөн нэвтрэх код (нууц үггүй, хүүхдэд зориулж)
//
//  Нууц үгийг scrypt-ээр хэшлэнэ (node:crypto, гадны сан шаардахгүй).
//  Сесс нь HttpOnly cookie + өгөгдлийн сангийн мөр.
// ===========================================================================
import crypto from 'node:crypto';
import { db } from './db.js';

const COOKIE = 'rt_sid';
const SESSION_DAYS = 30;
// Прокси (Caddy/nginx) ард HTTPS дээр ажиллаж байвал cookie-г Secure болгоно
const SECURE_COOKIE = process.env.SECURE_COOKIES === '1';

// ---------------------------------------------------------------------------
//  Нууц үг
// ---------------------------------------------------------------------------
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

export function hashSecret(secret) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(secret, salt, SCRYPT.keylen, SCRYPT).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifySecret(secret, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const [algo, salt, hash] = stored.split('$');
  if (algo !== 'scrypt' || !salt || !hash) return false;
  let calc;
  try {
    calc = crypto.scryptSync(secret, salt, SCRYPT.keylen, SCRYPT);
  } catch {
    return false;
  }
  const want = Buffer.from(hash, 'hex');
  if (want.length !== calc.length) return false;
  return crypto.timingSafeEqual(want, calc);      // хугацааны халдлагаас хамгаална
}

// ---------------------------------------------------------------------------
//  Суралцагчийн нэвтрэх код
//  Хоёрдмол утгатай тэмдэгт (0/O, 1/I) ороогүй — хүүхэд уншиж бичихэд амар.
// ---------------------------------------------------------------------------
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateStudentCode() {
  for (let attempt = 0; attempt < 30; attempt++) {
    const bytes = crypto.randomBytes(8);
    let s = '';
    for (let i = 0; i < 8; i++) s += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    const code = `${s.slice(0, 4)}-${s.slice(4)}`;
    const dup = db.prepare('SELECT 1 FROM users WHERE login = ?').get(code);
    if (!dup) return code;
  }
  throw new Error('Нэвтрэх код үүсгэж чадсангүй');
}

/** Хэрэглэгчийн оруулсан кодыг хэвийн болгоно ("bata7k3m" → "BATA-7K3M"). */
export function normalizeCode(raw) {
  const s = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return s.length === 8 ? `${s.slice(0, 4)}-${s.slice(4)}` : s;
}

// ---------------------------------------------------------------------------
//  Cookie
// ---------------------------------------------------------------------------
export function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie;
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function cookieAttrs(maxAgeSec) {
  const a = [`Path=/`, `HttpOnly`, `SameSite=Lax`, `Max-Age=${maxAgeSec}`];
  if (SECURE_COOKIE) a.push('Secure');
  return a.join('; ');
}

// ---------------------------------------------------------------------------
//  Сесс
// ---------------------------------------------------------------------------
export function createSession(res, userId, ua = '') {
  const sid = crypto.randomBytes(32).toString('base64url');
  const exp = new Date(Date.now() + SESSION_DAYS * 86400e3).toISOString();
  db.prepare(`INSERT INTO auth_sessions (sid, user_id, expires_at, ua) VALUES (?,?,?,?)`)
    .run(sid, userId, exp, String(ua).slice(0, 200));
  db.prepare(`UPDATE users SET last_login = datetime('now','localtime') WHERE id = ?`).run(userId);
  res.setHeader('Set-Cookie', `${COOKIE}=${sid}; ${cookieAttrs(SESSION_DAYS * 86400)}`);
  return sid;
}

export function destroySession(req, res) {
  const sid = parseCookies(req)[COOKIE];
  if (sid) db.prepare('DELETE FROM auth_sessions WHERE sid = ?').run(sid);
  res.setHeader('Set-Cookie', `${COOKIE}=; ${cookieAttrs(0)}`);
}

/** Cookie-гээс хэрэглэгчийг олно. Хугацаа нь дууссан сессийг устгана. */
export function userFromRequest(req) {
  const sid = parseCookies(req)[COOKIE];
  if (!sid) return null;
  const row = db.prepare(
    `SELECT u.*, s.expires_at
       FROM auth_sessions s JOIN users u ON u.id = s.user_id
      WHERE s.sid = ?`
  ).get(sid);
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM auth_sessions WHERE sid = ?').run(sid);
    return null;
  }
  if (!row.active) return null;
  delete row.pass_hash;
  return row;
}

/** Хугацаа дууссан сессүүдийг цэвэрлэнэ (үе үе дуудна). */
export function pruneSessions() {
  const r = db.prepare(`DELETE FROM auth_sessions WHERE expires_at < datetime('now')`).run();
  return r.changes;
}

// ---------------------------------------------------------------------------
//  Middleware
// ---------------------------------------------------------------------------
export function attachUser(req, res, next) {
  req.user = userFromRequest(req);
  next();
}

export function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ ok: false, error: 'Нэвтрэх шаардлагатай' });
  next();
}

export function requireTeacher(req, res, next) {
  if (!req.user) return res.status(401).json({ ok: false, error: 'Нэвтрэх шаардлагатай' });
  if (req.user.role !== 'teacher') {
    return res.status(403).json({ ok: false, error: 'Зөвхөн багшид зориулсан' });
  }
  next();
}

export function requireStudent(req, res, next) {
  if (!req.user) return res.status(401).json({ ok: false, error: 'Нэвтрэх шаардлагатай' });
  if (req.user.role !== 'student') {
    return res.status(403).json({ ok: false, error: 'Зөвхөн суралцагчид зориулсан' });
  }
  next();
}

// ---------------------------------------------------------------------------
//  Нэвтрэх оролдлогын хязгаар (энгийн санах ойн тоолуур)
//  Public сервер тул кодыг дэс дараалан таахаас хамгаална.
// ---------------------------------------------------------------------------
const attempts = new Map();   // key -> { n, until }
const MAX_ATTEMPTS = 10;
const WINDOW_MS = 10 * 60e3;

export function loginThrottle(key) {
  const now = Date.now();
  const rec = attempts.get(key);
  if (rec && rec.until > now && rec.n >= MAX_ATTEMPTS) {
    return Math.ceil((rec.until - now) / 1000);     // хэдэн секунд хүлээхийг буцаана
  }
  return 0;
}

export function loginFailed(key) {
  const now = Date.now();
  const rec = attempts.get(key);
  if (!rec || rec.until <= now) attempts.set(key, { n: 1, until: now + WINDOW_MS });
  else rec.n++;
}

export function loginOk(key) { attempts.delete(key); }

// Санах ойг хэт хуримтлуулахгүй
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of attempts) if (v.until <= now) attempts.delete(k);
}, WINDOW_MS).unref();

export { COOKIE };
