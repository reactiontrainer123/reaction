// ===========================================================================
//  REST API
//
//  Эрхийн хүрээ:
//    * Багш      — өөрийн төхөөрөмж, тоглогч, тоглолтыг удирдана
//    * Суралцагч — ЗӨВХӨН өөрийн тоглолт, статистикаа харна
//
//  Хүсэлт бүрийн өгөгдөл owner_id / user_id-гаар хязгаарлагдана — өөр
//  багшийн өгөгдөл хэзээ ч гарахгүй.
// ===========================================================================
import { readFileSync } from 'node:fs';
import express from 'express';
import { db, log, adoptOrphans } from './db.js';
import { hub } from './hub.js';
import {
  LEVELS, MODES, PATTERNS, LIMBS, BUTTON_COUNT,
  HAND_COUNT, FOOT_COUNT, FOOT_FIRST,
  normalizeConfig, maskToButtons, buttonsToMask, btnName,
} from './levels.js';
import {
  hashSecret, verifySecret, createSession, destroySession,
  requireAuth, requireTeacher, generateStudentCode, normalizeCode,
  loginThrottle, loginFailed, loginOk,
} from './auth.js';

export const router = express.Router();

/** package.json-ийн хувилбар — /api/health-аар гаргана. */
const APP_VERSION = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8')
).version;

const ok = (res, data = {}) => res.json({ ok: true, ...data });
const fail = (res, code, error) => res.status(code).json({ ok: false, error });

const wrap = (fn) => (req, res) => {
  try {
    fn(req, res);
  } catch (e) {
    console.error('[api]', e.message);
    if (!res.headersSent) fail(res, 400, e.message || 'Алдаа');
  }
};

/** Хэрэглэгчийн харж болох тоглолтын WHERE нөхцөл. */
function scopeClause(user, alias = 's') {
  if (user.role === 'teacher') return { sql: `${alias}.owner_id = ?`, args: [user.id] };
  // Суралцагч: өөрийн аккаунттай холбоотой тоглогчийн тоглолтууд
  return {
    sql: `${alias}.player_id IN (SELECT id FROM players WHERE user_id = ?)`,
    args: [user.id],
  };
}

/** Тоглогч нь хүсэлт гаргагчид харагдах эсэх. */
function playerVisible(user, playerId) {
  if (!playerId) return false;
  if (user.role === 'teacher') {
    return !!db.prepare('SELECT 1 FROM players WHERE id=? AND owner_id=?').get(playerId, user.id);
  }
  return !!db.prepare('SELECT 1 FROM players WHERE id=? AND user_id=?').get(playerId, user.id);
}

/** Төхөөрөмж нь багшид харьяалагдах эсэх. */
function ownDevice(user, deviceId) {
  const row = db.prepare('SELECT * FROM devices WHERE device_id=? AND owner_id=?')
    .get(String(deviceId || ''), user.id);
  if (!row) throw new Error('Төхөөрөмж таны бүртгэлд байхгүй');
  return row;
}

// ===========================================================================
//  НЭВТРЭЛТ
// ===========================================================================
/**
 * Эрүүл мэндийн шалгалт. Нэвтрэлт шаардахгүй — байрлуулсны дараа аль
 * хувилбар ажиллаж байгааг гаднаас шалгахад хэрэглэнэ.
 */
router.get('/health', (req, res) => ok(res, {
  version: APP_VERSION,
  time: new Date().toISOString(),
  uptimeSec: Math.round(process.uptime()),
}));

router.get('/auth/me', (req, res) => {
  if (!req.user) return ok(res, { user: null });
  ok(res, {
    user: {
      id: req.user.id, name: req.user.name, role: req.user.role,
      login: req.user.role === 'teacher' ? req.user.login : undefined,
    },
  });
});

/** Багшийн бүртгэл. */
router.post('/auth/register', wrap((req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const pass = String(req.body.password || '');
  const name = String(req.body.name || '').trim();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return fail(res, 400, 'И-мэйл буруу байна');
  if (pass.length < 8) return fail(res, 400, 'Нууц үг 8-аас дээш тэмдэгт байх ёстой');
  if (name.length < 2) return fail(res, 400, 'Нэрээ бичнэ үү');

  const dup = db.prepare('SELECT 1 FROM users WHERE login=?').get(email);
  if (dup) return fail(res, 409, 'Энэ и-мэйл аль хэдийн бүртгэлтэй');

  const info = db.prepare(
    `INSERT INTO users (role, login, pass_hash, name) VALUES ('teacher',?,?,?)`
  ).run(email, hashSecret(pass), name);

  const userId = Number(info.lastInsertRowid);
  adoptOrphans();                         // v2-ийн эзэнгүй өгөгдлийг авна
  createSession(res, userId, req.headers['user-agent']);
  log({ message: `Шинэ багш бүртгэгдлээ: ${name}` });
  ok(res, { user: { id: userId, name, role: 'teacher' } });
}));

/** Багшийн нэвтрэлт. */
router.post('/auth/login', wrap((req, res) => {
  const email = String(req.body.email || req.body.login || '').trim().toLowerCase();
  const pass = String(req.body.password || '');
  const key = `t:${email}`;

  const wait = loginThrottle(key);
  if (wait) return fail(res, 429, `Хэт олон оролдлого. ${wait} секундын дараа дахин үзнэ үү`);

  const u = db.prepare(`SELECT * FROM users WHERE login=? AND role='teacher'`).get(email);
  if (!u || !u.active || !verifySecret(pass, u.pass_hash)) {
    loginFailed(key);
    return fail(res, 401, 'И-мэйл эсвэл нууц үг тохирохгүй');
  }
  loginOk(key);
  createSession(res, u.id, req.headers['user-agent']);
  ok(res, { user: { id: u.id, name: u.name, role: 'teacher' } });
}));

/** Суралцагчийн нэвтрэлт — зөвхөн кодоор. */
router.post('/auth/login-code', wrap((req, res) => {
  const code = normalizeCode(req.body.code);
  const key = `s:${code}`;

  const wait = loginThrottle(key);
  if (wait) return fail(res, 429, `Хэт олон оролдлого. ${wait} секундын дараа дахин үзнэ үү`);
  if (code.length !== 9) {
    loginFailed(key);
    return fail(res, 400, 'Код 8 тэмдэгт байх ёстой');
  }

  const u = db.prepare(`SELECT * FROM users WHERE login=? AND role='student'`).get(code);
  if (!u || !u.active) {
    loginFailed(key);
    return fail(res, 401, 'Ийм код олдсонгүй');
  }
  loginOk(key);
  createSession(res, u.id, req.headers['user-agent']);
  ok(res, { user: { id: u.id, name: u.name, role: 'student' } });
}));

router.post('/auth/logout', (req, res) => {
  destroySession(req, res);
  ok(res);
});

router.post('/auth/password', requireAuth, wrap((req, res) => {
  if (req.user.role !== 'teacher') return fail(res, 403, 'Зөвхөн багшид зориулсан');
  const cur = String(req.body.current || '');
  const next = String(req.body.password || '');
  if (next.length < 8) return fail(res, 400, 'Шинэ нууц үг 8-аас дээш тэмдэгт байх ёстой');
  const u = db.prepare('SELECT pass_hash FROM users WHERE id=?').get(req.user.id);
  if (!verifySecret(cur, u.pass_hash)) return fail(res, 401, 'Одоогийн нууц үг тохирохгүй');
  db.prepare('UPDATE users SET pass_hash=? WHERE id=?').run(hashSecret(next), req.user.id);
  // Бусад бүх сесс хүчингүй болно (аюулгүй байдлын үүднээс)
  db.prepare('DELETE FROM auth_sessions WHERE user_id=?').run(req.user.id);
  createSession(res, req.user.id, req.headers['user-agent']);
  ok(res);
}));

// ===========================================================================
//  ТӨХӨӨРӨМЖ
// ===========================================================================
router.get('/devices', requireTeacher, wrap((req, res) =>
  ok(res, { devices: hub.listDevicesFor(req.user.id) })));

/**
 * Төхөөрөмжийг аккаунтад холбох.
 * Нэг төхөөрөмж НЭГ Л аккаунтад холбогдоно — өөр хүн холбохыг хүсвэл
 * эхний эзэмшигч заавал бүртгэлээсээ устгах шаардлагатай.
 */
router.post('/devices/claim', requireTeacher, wrap((req, res) => {
  const deviceId = String(req.body.deviceId || '').trim().toUpperCase();
  const key = String(req.body.key || '').trim().toUpperCase();
  const name = String(req.body.name || '').trim();

  if (!/^RT-[0-9A-F]{6}$/.test(deviceId)) {
    return fail(res, 400, 'ID буруу байна (ж: RT-A1B2C3)');
  }
  const throttleKey = `d:${deviceId}`;
  const wait = loginThrottle(throttleKey);
  if (wait) return fail(res, 429, `Хэт олон оролдлого. ${wait} секундын дараа дахин үзнэ үү`);

  const row = db.prepare('SELECT * FROM devices WHERE device_id=?').get(deviceId);
  if (!row) {
    // Төхөөрөмж өөрөө эхний холболтоор бүртгэгддэг. Үүнгүйгээр Key-г
    // шалгах боломжгүй тул хүлээлгэж авахгүй.
    return fail(res, 404,
      'Төхөөрөмж хараахан сервертэй холбогдоогүй байна. Эхлээд WiFi-д холбож, LED удаан анивчихыг хүлээнэ үү.');
  }
  if (!verifySecret(key, row.key_hash)) {
    loginFailed(throttleKey);
    return fail(res, 401, 'Key тохирохгүй байна');
  }
  loginOk(throttleKey);

  if (row.owner_id && row.owner_id !== req.user.id) {
    return fail(res, 409,
      'Энэ төхөөрөмж өөр аккаунтад холбогдсон байна. Эхний эзэмшигч бүртгэлээсээ устгасны дараа холбох боломжтой.');
  }
  if (row.owner_id === req.user.id) return fail(res, 409, 'Энэ төхөөрөмж аль хэдийн таны бүртгэлд байна');

  db.prepare(
    `UPDATE devices SET owner_id=?, name=?, claimed_at=datetime('now','localtime') WHERE id=?`
  ).run(req.user.id, name || deviceId, row.id);

  // Онлайн байвал төхөөрөмжид мэдэгдэнэ
  hub.sendToDevice(deviceId, { t: 'claimed', name: name || deviceId });
  const live = hub.devices.get(deviceId);
  if (live) { live.ownerId = req.user.id; live.name = name || deviceId; }

  log({ message: `${req.user.name} төхөөрөмж холболоо: ${deviceId}` });
  ok(res, { device: hub.deviceStatus(deviceId) });
}));

router.patch('/devices/:deviceId', requireTeacher, wrap((req, res) => {
  const row = ownDevice(req.user, req.params.deviceId);
  const name = String(req.body.name || '').trim();
  if (!name) return fail(res, 400, 'Нэр хоосон байна');
  db.prepare('UPDATE devices SET name=? WHERE id=?').run(name, row.id);
  const live = hub.devices.get(row.device_id);
  if (live) live.name = name;
  ok(res, { device: hub.deviceStatus(row.device_id) });
}));

/** Бүртгэлээс устгах — өөр хүн холбох боломжтой болно. */
router.delete('/devices/:deviceId', requireTeacher, wrap((req, res) => {
  const row = ownDevice(req.user, req.params.deviceId);
  db.prepare('UPDATE devices SET owner_id=NULL, name=NULL, claimed_at=NULL WHERE id=?').run(row.id);
  const live = hub.devices.get(row.device_id);
  if (live) { live.ownerId = null; live.name = null; }
  hub.sendToDevice(row.device_id, { t: 'unclaimed' });
  log({ message: `${req.user.name} төхөөрөмжийг бүртгэлээс устгалаа: ${row.device_id}` });
  ok(res, { removed: row.device_id });
}));

router.post('/devices/:deviceId/test', requireTeacher, wrap((req, res) => {
  const row = ownDevice(req.user, req.params.deviceId);
  if (!hub.isOnline(row.device_id)) return fail(res, 409, 'Төхөөрөмж сүлжээнд холбогдоогүй байна');
  const mask = Number(req.body.mask);
  const ms = Math.min(2000, Math.max(50, Number(req.body.ms) || 400));
  const m = Number.isFinite(mask) ? (mask & 0xff) : 0xff;
  const sent = hub.sendToDevice(row.device_id, { t: 'test', mask: m, ms });
  if (!sent) return fail(res, 409, 'Илгээж чадсангүй');
  ok(res, { mask: m, ms, buttons: maskToButtons(m).map(btnName) });
}));

// ===========================================================================
//  ТОГЛОГЧ / СУРАЛЦАГЧ
// ===========================================================================
router.get('/players', requireAuth, wrap((req, res) => {
  if (req.user.role === 'student') {
    const rows = db.prepare(
      `SELECT p.*, (SELECT COUNT(*) FROM sessions s WHERE s.player_id=p.id AND s.status='completed') AS games
         FROM players p WHERE p.user_id=? ORDER BY p.name`
    ).all(req.user.id);
    return ok(res, { players: rows });
  }
  const rows = db.prepare(
    `SELECT p.*, u.login AS login_code,
            (SELECT COUNT(*) FROM sessions s WHERE s.player_id=p.id AND s.status='completed') AS games,
            (SELECT ROUND(AVG(s.avg_rt_ms),1) FROM sessions s
              WHERE s.player_id=p.id AND s.status='completed') AS avg_rt
       FROM players p LEFT JOIN users u ON u.id = p.user_id
      WHERE p.owner_id=? ORDER BY p.active DESC, p.name`
  ).all(req.user.id);
  ok(res, { players: rows });
}));

/**
 * Тоглогч нэмэх. `createLogin: true` үед суралцагчийн аккаунт бас үүсгэж
 * нэвтрэх код буцаана (хүүхдэд и-мэйл, нууц үг шаардахгүй).
 */
router.post('/players', requireTeacher, wrap((req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) return fail(res, 400, 'Нэр хоосон байна');
  const team = String(req.body.team || '').trim() || null;
  const note = String(req.body.note || '').trim() || null;
  const createLogin = req.body.createLogin !== false;      // өгөгдмөл: тийм

  const dup = db.prepare('SELECT 1 FROM players WHERE owner_id=? AND name=?')
    .get(req.user.id, name);
  if (dup) return fail(res, 409, 'Ийм нэртэй тоглогч аль хэдийн байна');

  const work = db.transaction(() => {
    let userId = null;
    let code = null;
    if (createLogin) {
      code = generateStudentCode();
      const info = db.prepare(
        `INSERT INTO users (role, login, name, teacher_id) VALUES ('student',?,?,?)`
      ).run(code, name, req.user.id);
      userId = Number(info.lastInsertRowid);
    }
    const info = db.prepare(
      `INSERT INTO players (owner_id, user_id, name, team, note) VALUES (?,?,?,?,?)`
    ).run(req.user.id, userId, name, team, note);
    return { playerId: Number(info.lastInsertRowid), code };
  });

  const { playerId, code } = work();
  log({ message: `Тоглогч нэмэгдлээ: ${name}` });
  ok(res, {
    player: db.prepare('SELECT * FROM players WHERE id=?').get(playerId),
    loginCode: code,
  });
}));

router.patch('/players/:id', requireTeacher, wrap((req, res) => {
  const p = db.prepare('SELECT * FROM players WHERE id=? AND owner_id=?')
    .get(req.params.id, req.user.id);
  if (!p) return fail(res, 404, 'Тоглогч олдсонгүй');

  const name = req.body.name === undefined ? p.name : String(req.body.name).trim();
  if (!name) return fail(res, 400, 'Нэр хоосон байна');
  const team = req.body.team === undefined ? p.team : (String(req.body.team).trim() || null);
  const note = req.body.note === undefined ? p.note : (String(req.body.note).trim() || null);
  const active = req.body.active === undefined ? p.active : (req.body.active ? 1 : 0);

  db.prepare('UPDATE players SET name=?, team=?, note=?, active=? WHERE id=?')
    .run(name, team, note, active, p.id);
  if (p.user_id && name !== p.name) {
    db.prepare('UPDATE users SET name=? WHERE id=?').run(name, p.user_id);
  }
  ok(res, { player: db.prepare('SELECT * FROM players WHERE id=?').get(p.id) });
}));

/** Нэвтрэх кодыг шинэчлэх (код тараагдсан/мартагдсан үед). */
router.post('/players/:id/reset-code', requireTeacher, wrap((req, res) => {
  const p = db.prepare('SELECT * FROM players WHERE id=? AND owner_id=?')
    .get(req.params.id, req.user.id);
  if (!p) return fail(res, 404, 'Тоглогч олдсонгүй');

  const code = generateStudentCode();
  if (p.user_id) {
    db.prepare('UPDATE users SET login=? WHERE id=?').run(code, p.user_id);
    db.prepare('DELETE FROM auth_sessions WHERE user_id=?').run(p.user_id);  // хуучин нэвтрэлт хүчингүй
  } else {
    const info = db.prepare(
      `INSERT INTO users (role, login, name, teacher_id) VALUES ('student',?,?,?)`
    ).run(code, p.name, req.user.id);
    db.prepare('UPDATE players SET user_id=? WHERE id=?').run(Number(info.lastInsertRowid), p.id);
  }
  ok(res, { loginCode: code });
}));

router.delete('/players/:id', requireTeacher, wrap((req, res) => {
  const p = db.prepare('SELECT * FROM players WHERE id=? AND owner_id=?')
    .get(req.params.id, req.user.id);
  if (!p) return fail(res, 404, 'Тоглогч олдсонгүй');
  const n = db.prepare(`SELECT COUNT(*) AS c FROM sessions WHERE player_id=?`).get(p.id).c;
  db.prepare('DELETE FROM players WHERE id=?').run(p.id);
  if (p.user_id) db.prepare('DELETE FROM users WHERE id=?').run(p.user_id);
  ok(res, { removed: p.id, sessionsKept: n });
}));

// ===========================================================================
//  ТҮВШИН БА ДАРААЛАЛ
// ===========================================================================
router.get('/levels', (req, res) =>
  ok(res, {
    levels: Object.values(LEVELS),
    modes: MODES,
    patterns: PATTERNS,
    limbs: Object.values(LIMBS),
    buttons: {
      count: BUTTON_COUNT,
      hand: HAND_COUNT,
      foot: FOOT_COUNT,
      footFirst: FOOT_FIRST,
    },
  }));

router.post('/sequence/preview', requireAuth, wrap((req, res) => {
  const cfg = normalizeConfig(req.body);
  ok(res, {
    config: { ...cfg, seq: undefined },
    steps: cfg.seq.map((mask, i) => ({
      i,
      mask,
      buttons: maskToButtons(mask),
      labels: maskToButtons(mask).map(btnName),
    })),
  });
}));

// ===========================================================================
//  ТОГЛОЛТ (зөвхөн багш)
// ===========================================================================
/**
 * Тохиргоог төхөөрөмж рүү илгээнэ.
 * Багш нэг удаад НЭГ төхөөрөмж ашиглана — deviceId хүсэлт бүрт шаардагдана.
 */
router.post('/game/prepare', requireTeacher, wrap((req, res) => {
  const device = ownDevice(req.user, req.body.deviceId);
  if (!hub.isOnline(device.device_id)) {
    return fail(res, 409, 'Төхөөрөмж сүлжээнд холбогдоогүй байна');
  }

  const playerId = Number(req.body.playerId) || null;
  if (!playerId) return fail(res, 400, 'Тоглогчоо сонгоно уу');
  if (!playerVisible(req.user, playerId)) return fail(res, 404, 'Тоглогч олдсонгүй');

  const cfg = normalizeConfig(req.body);
  const { sessionId } = hub.prepareSession({
    user: req.user, deviceId: device.device_id, playerId, cfg,
  });

  ok(res, {
    sessionId,
    deviceId: device.device_id,
    config: { ...cfg, seq: undefined },
    steps: cfg.seq.map((m) => maskToButtons(m)),
  });
}));

router.post('/game/start', requireTeacher, wrap((req, res) => {
  const device = ownDevice(req.user, req.body.deviceId);
  const sessionId = Number(req.body.sessionId);
  if (!sessionId) return fail(res, 400, 'sessionId шаардлагатай');
  const row = hub.startSession({ user: req.user, deviceId: device.device_id, sessionId });
  ok(res, { sessionId, started: true, total: row.steps_planned });
}));

router.post('/game/stop', requireTeacher, wrap((req, res) => {
  const device = ownDevice(req.user, req.body.deviceId);
  const sent = hub.stopSession({ user: req.user, deviceId: device.device_id });
  ok(res, { stopped: sent });
}));

router.get('/game/state', requireTeacher, wrap((req, res) => {
  const deviceId = String(req.query.deviceId || '');
  if (!deviceId) return ok(res, { devices: hub.listDevicesFor(req.user.id) });
  const device = ownDevice(req.user, deviceId);
  ok(res, { device: hub.deviceStatus(device.device_id) });
}));

// ===========================================================================
//  ТОГЛОЛТЫН ТҮҮХ
// ===========================================================================
router.get('/sessions', requireAuth, wrap((req, res) => {
  const sc = scopeClause(req.user);
  const args = [...sc.args];
  let extra = '';
  if (req.query.playerId) {
    if (!playerVisible(req.user, Number(req.query.playerId))) return fail(res, 404, 'Тоглогч олдсонгүй');
    extra += ' AND s.player_id=?'; args.push(req.query.playerId);
  }
  if (req.query.level && req.query.level !== 'all') { extra += ' AND s.level=?'; args.push(req.query.level); }
  if (req.query.limb && req.query.limb !== 'all') { extra += ' AND s.limb=?'; args.push(req.query.limb); }
  if (req.query.status) { extra += ' AND s.status=?'; args.push(req.query.status); }
  if (req.query.unassigned === '1') extra += ' AND s.player_id IS NULL';

  const limit = Math.min(500, Number(req.query.limit) || 100);
  const rows = db.prepare(
    `SELECT s.*, p.name AS player_name, d.name AS device_name
       FROM sessions s
       LEFT JOIN players p ON p.id = s.player_id
       LEFT JOIN devices d ON d.device_id = s.device_id
      WHERE ${sc.sql}${extra} AND s.status != 'prepared'
      ORDER BY s.id DESC LIMIT ?`
  ).all(...args, limit);
  ok(res, { sessions: rows });
}));

router.get('/sessions/:id', requireAuth, wrap((req, res) => {
  const sc = scopeClause(req.user);
  const s = db.prepare(
    `SELECT s.*, p.name AS player_name, d.name AS device_name
       FROM sessions s
       LEFT JOIN players p ON p.id = s.player_id
       LEFT JOIN devices d ON d.device_id = s.device_id
      WHERE s.id=? AND ${sc.sql}`
  ).get(req.params.id, ...sc.args);
  if (!s) return fail(res, 404, 'Тоглолт олдсонгүй');

  const steps = db.prepare('SELECT * FROM steps WHERE session_id=? ORDER BY step_idx').all(s.id);
  const presses = db.prepare('SELECT * FROM presses WHERE session_id=? ORDER BY id').all(s.id);
  const logs = db.prepare('SELECT * FROM event_log WHERE session_id=? ORDER BY id').all(s.id);
  ok(res, { session: s, steps, presses, logs });
}));

/** Офлайн ирсэн эзэнгүй тоглолтыг тоглогчид оноох. */
router.patch('/sessions/:id', requireTeacher, wrap((req, res) => {
  const s = db.prepare('SELECT * FROM sessions WHERE id=? AND owner_id=?')
    .get(req.params.id, req.user.id);
  if (!s) return fail(res, 404, 'Тоглолт олдсонгүй');
  const playerId = Number(req.body.playerId) || null;
  if (playerId && !playerVisible(req.user, playerId)) return fail(res, 404, 'Тоглогч олдсонгүй');
  db.prepare('UPDATE sessions SET player_id=? WHERE id=?').run(playerId, s.id);
  log({ sessionId: s.id, source: 'ui', message: playerId
    ? `Тоглолтыг тоглогчид оноолоо (#${playerId})` : 'Тоглолтын тоглогчийг хоослолоо' });
  ok(res, { session: db.prepare('SELECT * FROM sessions WHERE id=?').get(s.id) });
}));

router.delete('/sessions/:id', requireTeacher, wrap((req, res) => {
  const s = db.prepare('SELECT id FROM sessions WHERE id=? AND owner_id=?')
    .get(req.params.id, req.user.id);
  if (!s) return fail(res, 404, 'Тоглолт олдсонгүй');
  db.prepare('DELETE FROM sessions WHERE id=?').run(s.id);
  ok(res, { removed: s.id });
}));

router.get('/sessions/:id/export.csv', requireAuth, wrap((req, res) => {
  const sc = scopeClause(req.user);
  const s = db.prepare(
    `SELECT s.*, p.name AS player_name FROM sessions s
       LEFT JOIN players p ON p.id=s.player_id
      WHERE s.id=? AND ${sc.sql}`
  ).get(req.params.id, ...sc.args);
  if (!s) return fail(res, 404, 'Тоглолт олдсонгүй');

  const presses = db.prepare('SELECT * FROM presses WHERE session_id=? ORDER BY id').all(s.id);
  const rows = [
    ['session_id', 'player', 'level', 'limb', 'source', 'step', 'button',
     'is_target', 'phase', 'reaction_ms', 'hold_ms', 't_ms', 'created_at'],
  ];
  for (const p of presses) {
    rows.push([
      s.id, s.player_name || '', s.level, s.limb, s.source,
      p.step_idx + 1,                       // алхам 1-ээс
      btnName(p.button),                    // Г1 / Х3 — UI-тай ижил
      p.is_target, p.phase,
      p.reaction_ms ?? '', p.hold_ms ?? '', p.t_ms ?? '', p.created_at,
    ]);
  }
  const csv = rows.map((r) =>
    r.map((v) => {
      const s2 = String(v ?? '');
      return /[",\n]/.test(s2) ? `"${s2.replace(/"/g, '""')}"` : s2;
    }).join(',')
  ).join('\r\n');

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="session-${s.id}.csv"`);
  res.send('﻿' + csv);               // BOM — Excel дээр кирилл зөв гарна
}));

// ===========================================================================
//  СТАТИСТИК
// ===========================================================================
function playerStats(playerId, { level, limb } = {}) {
  const args = [playerId];
  const conds = [];
  if (level && level !== 'all') { conds.push('level=?'); args.push(level); }
  if (limb && limb !== 'all') { conds.push('limb=?'); args.push(limb); }
  // Хоёр хувилбар: sessions дээр шууд, мөн JOIN дотор s. префикстэй
  const extra = conds.length ? ` AND ${conds.join(' AND ')}` : '';
  const extraS = conds.length ? ` AND ${conds.map((c) => `s.${c}`).join(' AND ')}` : '';

  const sessions = db.prepare(
    `SELECT id, created_at, started_at, ended_at, level, mode, limb, source,
            steps_planned, steps_done, hits, misses, wrong_presses,
            avg_rt_ms, median_rt_ms, best_rt_ms, worst_rt_ms, avg_hold_ms, accuracy, total_ms
       FROM sessions
      WHERE player_id=? AND status='completed'${extra}
      ORDER BY id ASC`
  ).all(...args);

  // Товч тус бүрийн дундаж (зөвхөн зорилтот даралт)
  const byButton = db.prepare(
    `SELECT pr.button, COUNT(*) AS n,
            ROUND(AVG(pr.reaction_ms),1) AS avg_rt,
            ROUND(AVG(pr.hold_ms),1)     AS avg_hold
       FROM presses pr JOIN sessions s ON s.id=pr.session_id
      WHERE s.player_id=? AND s.status='completed' AND pr.is_target=1
            AND pr.phase='step'${extraS}
      GROUP BY pr.button ORDER BY pr.button`
  ).all(...args);

  const byLevel = db.prepare(
    `SELECT level, limb, COUNT(*) AS n,
            ROUND(AVG(avg_rt_ms),1) AS avg_rt,
            MIN(best_rt_ms)         AS best_rt,
            ROUND(AVG(accuracy),3)  AS accuracy
       FROM sessions WHERE player_id=? AND status='completed'
      GROUP BY level, limb ORDER BY level, limb`
  ).all(playerId);

  // Ахиц: эхний 3 ба сүүлийн 3 тоглолтын дундаж харьцуулалт
  const valid = sessions.filter((s) => s.avg_rt_ms != null);
  const head = valid.slice(0, Math.min(3, valid.length));
  const tail = valid.slice(-Math.min(3, valid.length));
  const mean = (a, k) => (a.length ? a.reduce((x, y) => x + y[k], 0) / a.length : null);
  const firstAvg = mean(head, 'avg_rt_ms');
  const lastAvg = mean(tail, 'avg_rt_ms');

  return {
    sessions,
    byButton: byButton.map((b) => ({ ...b, label: btnName(b.button) })),
    byLevel,
    progress: {
      count: valid.length,
      firstAvgRt: firstAvg,
      lastAvgRt: lastAvg,
      improvementPct: firstAvg && lastAvg ? ((firstAvg - lastAvg) / firstAvg) * 100 : null,
      bestRt: valid.length ? Math.min(...valid.map((s) => s.best_rt_ms ?? Infinity)) : null,
    },
  };
}

router.get('/stats/player/:id', requireAuth, wrap((req, res) => {
  const id = Number(req.params.id);
  if (!playerVisible(req.user, id)) return fail(res, 404, 'Тоглогч олдсонгүй');
  const p = db.prepare('SELECT * FROM players WHERE id=?').get(id);
  ok(res, { player: p, ...playerStats(id, req.query) });
}));

/** Суралцагчийн өөрийн хураангуй. */
router.get('/stats/me', requireAuth, wrap((req, res) => {
  const players = req.user.role === 'student'
    ? db.prepare('SELECT * FROM players WHERE user_id=?').all(req.user.id)
    : [];
  if (!players.length) return ok(res, { player: null, sessions: [], byButton: [], byLevel: [], progress: null });
  // Хүүхэд ихэвчлэн нэг бүртгэлтэй — хэрэв хэд байвал эхнийхийг
  const p = players[0];
  ok(res, { player: p, ...playerStats(p.id, req.query) });
}));

router.get('/stats/overview', requireAuth, wrap((req, res) => {
  const sc = scopeClause(req.user);
  const leaderboard = db.prepare(
    `SELECT p.id, p.name, p.team, s.level, s.limb,
            COUNT(*)                  AS games,
            ROUND(AVG(s.avg_rt_ms),1) AS avg_rt,
            MIN(s.best_rt_ms)         AS best_rt,
            ROUND(AVG(s.accuracy),3)  AS accuracy
       FROM sessions s JOIN players p ON p.id=s.player_id
      WHERE s.status='completed' AND ${sc.sql}
      GROUP BY p.id, s.level, s.limb
      ORDER BY s.level, s.limb, avg_rt ASC`
  ).all(...sc.args);

  const totals = db.prepare(
    `SELECT COUNT(*) AS games, ROUND(AVG(avg_rt_ms),1) AS avg_rt,
            SUM(steps_done) AS steps
       FROM sessions s WHERE status='completed' AND ${sc.sql}`
  ).get(...sc.args);

  const extra = req.user.role === 'teacher'
    ? db.prepare('SELECT COUNT(*) AS players FROM players WHERE owner_id=?').get(req.user.id)
    : { players: 1 };

  const unassigned = req.user.role === 'teacher'
    ? db.prepare(`SELECT COUNT(*) AS c FROM sessions
                   WHERE owner_id=? AND player_id IS NULL AND status!='prepared'`)
        .get(req.user.id).c
    : 0;

  ok(res, { leaderboard, totals: { ...totals, ...extra }, unassigned });
}));

// ===========================================================================
//  ЛОГ
// ===========================================================================
router.get('/logs', requireAuth, wrap((req, res) => {
  const limit = Math.min(1000, Number(req.query.limit) || 200);
  if (req.query.sessionId) {
    const sc = scopeClause(req.user);
    const s = db.prepare(`SELECT id FROM sessions s WHERE s.id=? AND ${sc.sql}`)
      .get(req.query.sessionId, ...sc.args);
    if (!s) return fail(res, 404, 'Тоглолт олдсонгүй');
    return ok(res, {
      logs: db.prepare('SELECT * FROM event_log WHERE session_id=? ORDER BY id DESC LIMIT ?')
        .all(s.id, limit),
    });
  }
  if (req.user.role !== 'teacher') return ok(res, { logs: [] });
  // Багш: өөрийн тоглолтуудын лог + эзэнгүй системийн лог
  const rows = db.prepare(
    `SELECT l.* FROM event_log l
      LEFT JOIN sessions s ON s.id = l.session_id
     WHERE l.session_id IS NULL OR s.owner_id = ?
     ORDER BY l.id DESC LIMIT ?`
  ).all(req.user.id, limit);
  ok(res, { logs: rows });
}));

export { ok, fail };
