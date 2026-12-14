// ===========================================================================
//  HUB  —  төхөөрөмжийн WebSocket СЕРВЕР + хөтчийн шууд урсгал
//
//  v2-оос ЭРГЭСЭН: өмнө нь сервер ESP32 рүү залгадаг байсан. Одоо ESP32
//  интернэтээр гарч сервер рүү залгана (/ws/device). Тул NAT, port
//  forwarding, тогтмол IP шаардлагагүй.
//
//  Хэмжилт нь үе явж байхад НЭГ Ч ИРЭХГҮЙ. Үе дуусмагц төхөөрөмж бүх
//  цагийг нэг `report` болгож илгээнэ (`ingestReport`). Явцыг зөвхөн
//  `prog` гэсэн жижиг дохиогоор дагана — цаггүй, зөвхөн алхмын дугаар.
// ===========================================================================
import { WebSocketServer } from 'ws';
import { db, log } from './db.js';
import { hashSecret, verifySecret, userFromRequest } from './auth.js';
import { maskToButtons, MODE_CODE, LIMB_CODE, maskLimb } from './levels.js';

const MODE_NAME = Object.fromEntries(Object.entries(MODE_CODE).map(([k, v]) => [v, k]));
const LIMB_NAME = Object.fromEntries(Object.entries(LIMB_CODE).map(([k, v]) => [v, k]));

const OFFLINE_AFTER_MS = 45000;   // heartbeat ирэхгүй бол офлайн гэж тооцно

const nowIso = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

class Hub {
  constructor() {
    /** deviceId -> { ws, dbId, ownerId, name, fw, rssi, queued, state, stepIdx, stepTotal, lastSeen, live } */
    this.devices = new Map();
    /** Set<{ ws, userId, role }> */
    this.uiClients = new Set();
  }

  // =========================================================== UI тараалт
  emitToUser(userId, type, payload = {}) {
    if (!userId) return;
    const msg = JSON.stringify({ type, ...payload });
    for (const c of this.uiClients) {
      if (c.userId === userId && c.ws.readyState === 1) {
        try { c.ws.send(msg); } catch { /* noop */ }
      }
    }
  }

  /** Төхөөрөмжийн эзэмшигчийн бүх хөтөч рүү. */
  emitToOwner(deviceId, type, payload = {}) {
    const d = this.devices.get(deviceId);
    const ownerId = d ? d.ownerId : this.deviceRow(deviceId)?.owner_id;
    if (ownerId) this.emitToUser(ownerId, type, { deviceId, ...payload });
  }

  // =========================================================== Төхөөрөмж
  deviceRow(deviceId) {
    return db.prepare('SELECT * FROM devices WHERE device_id = ?').get(deviceId);
  }

  isOnline(deviceId) {
    const d = this.devices.get(deviceId);
    return !!d && d.ws.readyState === 1 && Date.now() - d.lastSeen < OFFLINE_AFTER_MS;
  }

  /** Нэг төхөөрөмжийн одоогийн төлөв (UI-д харуулахад). */
  deviceStatus(deviceId) {
    const row = this.deviceRow(deviceId);
    const live = this.devices.get(deviceId);
    return {
      deviceId,
      name: row?.name || live?.name || null,
      online: this.isOnline(deviceId),
      state: live?.state || 'offline',
      stepIdx: live?.stepIdx ?? 0,
      stepTotal: live?.stepTotal ?? 0,
      fw: live?.fw || row?.fw || null,
      rssi: live?.rssi ?? row?.last_rssi ?? null,
      queued: live?.queued ?? 0,
      lastSeen: row?.last_seen || null,
      claimed: !!row?.owner_id,
    };
  }

  /** Багшийн бүх төхөөрөмж, бэлэн/холбогдоогүй төлөвтэй. */
  listDevicesFor(userId) {
    const rows = db.prepare(
      'SELECT * FROM devices WHERE owner_id = ? ORDER BY claimed_at'
    ).all(userId);
    return rows.map((r) => ({ ...this.deviceStatus(r.device_id), dbId: r.id }));
  }

  sendToDevice(deviceId, msg) {
    const d = this.devices.get(deviceId);
    if (!d || d.ws.readyState !== 1) return false;
    try {
      d.ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  // =========================================================== Сокет
  attach(server) {
    const wssDevice = new WebSocketServer({ noServer: true });
    const wssUi = new WebSocketServer({ noServer: true });

    wssDevice.on('connection', (ws, req) => this.onDeviceSocket(ws, req));
    wssUi.on('connection', (ws, req, user) => this.onUiSocket(ws, user));

    server.on('upgrade', (req, socket, head) => {
      const path = (req.url || '').split('?')[0];
      if (path === '/ws/device') {
        wssDevice.handleUpgrade(req, socket, head, (ws) => wssDevice.emit('connection', ws, req));
        return;
      }
      if (path === '/ws/ui') {
        // Хөтчийн сокетыг cookie-гээр нэвтрүүлнэ — нэвтрээгүй бол татгалзана
        const user = userFromRequest(req);
        if (!user) {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
          socket.destroy();
          return;
        }
        wssUi.handleUpgrade(req, socket, head, (ws) => wssUi.emit('connection', ws, req, user));
        return;
      }
      socket.destroy();
    });

    // Хугацаа дууссан холболтыг цэвэрлэх
    this.sweeper = setInterval(() => this.sweep(), 15000);
    this.sweeper.unref?.();
  }

  sweep() {
    for (const [id, d] of this.devices) {
      if (d.ws.readyState !== 1 || Date.now() - d.lastSeen > OFFLINE_AFTER_MS) {
        this.devices.delete(id);
        this.emitToOwner(id, 'device_status', this.deviceStatus(id));
      }
    }
  }

  // ----------------------------------------------------------- UI сокет
  onUiSocket(ws, user) {
    const client = { ws, userId: user.id, role: user.role };
    this.uiClients.add(client);

    ws.send(JSON.stringify({
      type: 'hello',
      user: { id: user.id, name: user.name, role: user.role },
      devices: user.role === 'teacher' ? this.listDevicesFor(user.id) : [],
    }));

    ws.on('message', (raw) => {
      let m;
      try { m = JSON.parse(raw.toString()); } catch { return; }
      if (m.t === 'ping') ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
    });
    ws.on('close', () => this.uiClients.delete(client));
    ws.on('error', () => this.uiClients.delete(client));
  }

  // -------------------------------------------------------- Төхөөрөмжийн сокет
  onDeviceSocket(ws, req) {
    const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim()
      || req.socket.remoteAddress || '';
    let deviceId = null;
    let authed = false;

    const fail = (msg) => {
      try { ws.send(JSON.stringify({ t: 'error', msg })); } catch { /* noop */ }
      setTimeout(() => ws.close(), 100);
    };

    ws.on('message', (raw) => {
      let m;
      try { m = JSON.parse(raw.toString()); } catch { return; }

      // ---- Нэвтрэлт: эхний мессеж ҮРГЭЛЖ hello байх ёстой ----
      if (m.t === 'hello') {
        const id = String(m.dev || '').trim();
        const key = String(m.key || '');
        if (!/^RT-[0-9A-F]{6}$/.test(id) || key.length < 8) return fail('bad-hello');

        let row = this.deviceRow(id);
        if (!row) {
          // Эхний холболт: төхөөрөмж өөрөө бүртгүүлнэ (эзэнгүйгээр).
          // Багш дараа нь ID + Key-гээр өөрийн аккаунтад холбоно.
          db.prepare(
            `INSERT INTO devices (device_id, key_hash, fw, btn_count, last_seen, last_ip, last_rssi)
             VALUES (?,?,?,?,datetime('now','localtime'),?,?)`
          ).run(id, hashSecret(key), String(m.fw || ''), Number(m.btns) || 8, ip, Number(m.rssi) || null);
          row = this.deviceRow(id);
          console.log(`[device] ШИНЭ төхөөрөмж бүртгэгдлээ: ${id}`);
          log({ source: 'device', message: `Шинэ төхөөрөмж бүртгэгдлээ: ${id}` });
        } else if (!verifySecret(key, row.key_hash)) {
          console.warn(`[device] ${id}: Key тохирохгүй`);
          log({ level: 'warn', source: 'device', message: `${id}: Key тохирохгүй холболт` });
          return fail('bad-key');
        }

        deviceId = id;
        authed = true;

        db.prepare(
          `UPDATE devices SET fw=?, btn_count=?, last_seen=datetime('now','localtime'),
                              last_ip=?, last_rssi=? WHERE device_id=?`
        ).run(String(m.fw || row.fw || ''), Number(m.btns) || row.btn_count || 8,
              ip, Number(m.rssi) || null, id);

        this.devices.set(id, {
          ws,
          dbId: row.id,
          ownerId: row.owner_id,
          name: row.name,
          fw: String(m.fw || ''),
          rssi: Number(m.rssi) || null,
          queued: Number(m.queued) || 0,
          state: 'idle',
          stepIdx: 0,
          stepTotal: 0,
          lastSeen: Date.now(),
        });

        ws.send(JSON.stringify({
          t: 'auth_ok',
          claimed: !!row.owner_id,
          name: row.name || '',
        }));

        console.log(`[device] ${id} холбогдлоо  fw=${m.fw}  queued=${m.queued}  ip=${ip}`);
        this.emitToOwner(id, 'device_status', this.deviceStatus(id));
        return;
      }

      if (!authed || !deviceId) return fail('not-authed');

      const d = this.devices.get(deviceId);
      if (d) d.lastSeen = Date.now();

      switch (m.t) {
        case 'hb':
          if (d) { d.rssi = m.rssi ?? d.rssi; d.queued = m.q ?? d.queued; }
          db.prepare(
            `UPDATE devices SET last_seen=datetime('now','localtime'), last_rssi=? WHERE device_id=?`
          ).run(Number(m.rssi) || null, deviceId);
          this.emitToOwner(deviceId, 'device_status', this.deviceStatus(deviceId));
          break;

        case 'state':
          if (d) {
            d.state = String(m.s || 'idle');
            d.stepIdx = Number(m.i) || 0;
            d.stepTotal = Number(m.n) || 0;
            d.queued = m.q ?? d.queued;
          }
          this.emitToOwner(deviceId, 'device_status', this.deviceStatus(deviceId));
          break;

        case 'cfg_ok':
          this.emitToOwner(deviceId, 'cfg_ok', { steps: m.steps });
          break;

        // Явцын дохио — ЦАГГҮЙ, зөвхөн "хэд дэх алхам асав"
        case 'prog':
          if (d) { d.state = 'running'; d.stepIdx = Number(m.i) || 0; d.stepTotal = Number(m.n) || 0; }
          this.emitToOwner(deviceId, 'prog', {
            i: Number(m.i) || 0,
            n: Number(m.n) || 0,
            targets: maskToButtons(Number(m.mask) || 0),
            cue: m.cue || 'light',
          });
          break;

        case 'report':
          this.ingestReport(deviceId, m);
          break;

        case 'test_ok':
          this.emitToOwner(deviceId, 'test_ok', { mask: m.mask });
          break;

        case 'pong':
          break;

        case 'error':
          console.warn(`[device] ${deviceId} алдаа: ${m.msg}`);
          this.emitToOwner(deviceId, 'device_error', { msg: String(m.msg || '') });
          break;

        default:
          break;
      }
    });

    const bye = () => {
      if (deviceId && this.devices.get(deviceId)?.ws === ws) {
        this.devices.delete(deviceId);
        console.log(`[device] ${deviceId} салсан`);
        this.emitToOwner(deviceId, 'device_status', this.deviceStatus(deviceId));
      }
    };
    ws.on('close', bye);
    ws.on('error', bye);

    // Нэвтрэхгүй бол 10 секундын дараа хаана
    setTimeout(() => { if (!authed) { try { ws.close(); } catch { /* noop */ } } }, 10000);
  }

  // ===================================================== Үе бэлтгэх/эхлүүлэх
  /**
   * Тохиргоог төхөөрөмж рүү илгээж, `prepared` статустай мөр үүсгэнэ.
   * @returns {{ sessionId:number }}
   */
  prepareSession({ user, deviceId, playerId, cfg }) {
    const seqButtons = cfg.seq.map((mask) => maskToButtons(mask));

    // Өмнөх дуусаагүй бэлтгэлийг цэвэрлэнэ
    db.prepare(`DELETE FROM sessions WHERE owner_id=? AND device_id=? AND status='prepared'`)
      .run(user.id, deviceId);

    const info = db.prepare(
      `INSERT INTO sessions
         (owner_id, player_id, device_id, level, mode, limb, pattern, steps_planned,
          gap_ms, timeout_ms, countdown_ms, cue_mode, source, seq_json, status)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'online',?,'prepared')`
    ).run(user.id, playerId, deviceId, cfg.level, cfg.mode, cfg.limb, cfg.pattern,
          cfg.steps, cfg.gapMs, cfg.timeoutMs, cfg.countdownMs, cfg.cueMode,
          JSON.stringify(seqButtons));

    const sessionId = Number(info.lastInsertRowid);

    const ok = this.sendToDevice(deviceId, {
      t: 'cfg',
      level: cfg.level,
      mode: MODE_CODE[cfg.mode] ?? 0,
      limb: LIMB_CODE[cfg.limb] ?? 0,
      seq: cfg.seq,
      gapMs: cfg.gapMs,
      timeoutMs: cfg.timeoutMs,
      countdownMs: cfg.countdownMs,
      requireRelease: true,
      // 'sound' горимд реле татахгүй — дохиог веб дуугаар өгнө
      lights: cfg.cueMode !== 'sound',
      player: playerId,
    });

    if (!ok) {
      db.prepare('DELETE FROM sessions WHERE id=?').run(sessionId);
      throw new Error('Төхөөрөмж сүлжээнд холбогдоогүй байна');
    }

    this.emitToUser(user.id, 'prepared', { deviceId, sessionId, cfg });
    return { sessionId };
  }

  startSession({ user, deviceId, sessionId }) {
    const row = db.prepare(
      `SELECT * FROM sessions WHERE id=? AND owner_id=? AND device_id=?`
    ).get(sessionId, user.id, deviceId);
    if (!row) throw new Error('Тоглолт олдсонгүй');
    if (row.status !== 'prepared') throw new Error('Энэ тоглолт аль хэдийн эхэлсэн');

    const ok = this.sendToDevice(deviceId, { t: 'start', sid: sessionId });
    if (!ok) throw new Error('Төхөөрөмж сүлжээнд холбогдоогүй байна');

    db.prepare(
      `UPDATE sessions SET status='running', started_at=datetime('now','localtime') WHERE id=?`
    ).run(sessionId);

    const player = row.player_id
      ? db.prepare('SELECT name FROM players WHERE id=?').get(row.player_id)
      : null;

    log({ sessionId, source: 'server', message:
      `Тоглолт эхэллээ — ${player?.name || 'тодорхойгүй'}, түвшин ${row.level}, ${row.limb}` });

    this.emitToUser(user.id, 'session_started', {
      deviceId,
      sessionId,
      playerName: player?.name || null,
      level: row.level,
      limb: row.limb,
      mode: row.mode,
      total: row.steps_planned,
      countdownMs: row.countdown_ms,
      gapMs: row.gap_ms,
      cueMode: row.cue_mode,
    });
    return row;
  }

  stopSession({ user, deviceId }) {
    const ok = this.sendToDevice(deviceId, { t: 'stop' });
    const running = db.prepare(
      `SELECT id FROM sessions WHERE owner_id=? AND device_id=? AND status='running'
       ORDER BY id DESC LIMIT 1`
    ).get(user.id, deviceId);
    if (running) log({ sessionId: running.id, source: 'ui', message: 'Хэрэглэгч тасаллаа' });
    return ok;
  }

  // ===================================================== ТАЙЛАН ХҮЛЭЭН АВАХ
  /**
   * Төхөөрөмжөөс ирсэн нэг удаагийн тайланг өгөгдлийн санд бичнэ.
   *
   * Позицон талбарууд (JSON-г багасгахын тулд):
   *   steps[]   = [mask, tOn, rt, wrong, res]        res: 1=hit 0=miss
   *   presses[] = [step, btn, ok, ph, rt, hold, t]   ph: 0=step 1=gap
   */
  ingestReport(deviceId, m) {
    const ack = () => this.sendToDevice(deviceId, { t: 'report_ok', sid: m.sid || 0 });
    const row = this.deviceRow(deviceId);
    if (!row) return ack();

    const rid = String(m.rid || '') || null;

    // --- Давхардал: ack алдагдаад төхөөрөмж дахин илгээсэн байж магадгүй ---
    if (rid) {
      const dup = db.prepare('SELECT id FROM sessions WHERE device_id=? AND rid=?')
        .get(deviceId, rid);
      if (dup) {
        console.log(`[report] ${deviceId} давхардсан тайлан (rid=${rid}) — хаялаа`);
        return ack();
      }
    }

    const steps = Array.isArray(m.steps) ? m.steps : [];
    const presses = Array.isArray(m.presses) ? m.presses : [];
    const source = m.src === 'offline' ? 'offline' : 'online';
    const modeName = MODE_NAME[Number(m.mode)] || 'single';
    const limbName = LIMB_NAME[Number(m.limb)] || 'hand';
    const totalMs = Number(m.totalMs) || 0;

    // --- Хугацаа: төхөөрөмжийн эпох (NTP-ээр) эсвэл серверийн одоо ---
    const tsSec = Number(m.ts) || 0;
    const endMs = tsSec > 1600000000 ? tsSec * 1000 : Date.now();
    const toLocal = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
    const startedAt = toLocal(endMs - totalMs);
    const endedAt = toLocal(endMs);

    const status = m.fin === 'completed' ? 'completed' : 'aborted';

    const work = db.transaction(() => {
      // --- Үеийн мөрийг олох, эсвэл шинээр үүсгэх (офлайн) ---
      let sid = Number(m.sid) || 0;
      let session = sid
        ? db.prepare('SELECT * FROM sessions WHERE id=? AND device_id=?').get(sid, deviceId)
        : null;

      if (!session) {
        // Офлайн тоглолт (эсвэл серверийн мөр алга болсон): шинээр үүсгэнэ.
        // Тоглогчийг төхөөрөмжийн кэшлэсэн playerId-аар онооно; эзэмшигчид
        // харьяалагдахгүй бол NULL — багш дараа нь өөрөө онооно.
        let playerId = Number(m.player) || null;
        if (playerId && row.owner_id) {
          const okPlayer = db.prepare('SELECT id FROM players WHERE id=? AND owner_id=?')
            .get(playerId, row.owner_id);
          if (!okPlayer) playerId = null;
        } else if (!row.owner_id) {
          playerId = null;
        }

        const seqButtons = steps.map((s) => maskToButtons(Number(s[0]) || 0));
        const info = db.prepare(
          `INSERT INTO sessions
             (owner_id, player_id, device_id, level, mode, limb, pattern, steps_planned,
              gap_ms, timeout_ms, countdown_ms, cue_mode, source, rid, seq_json, status,
              started_at)
           VALUES (?,?,?,?,?,?,'random',?,?,?,?,?,?,?,?,'running',?)`
        ).run(row.owner_id, playerId, deviceId, Number(m.lv) || 1, modeName, limbName,
              Number(m.n) || steps.length, Number(m.gapMs) || 0, Number(m.toMs) || 0,
              Number(m.cdMs) || 0, m.cue === 'sound' ? 'sound' : 'light', source, rid,
              JSON.stringify(seqButtons), startedAt);
        sid = Number(info.lastInsertRowid);
        session = db.prepare('SELECT * FROM sessions WHERE id=?').get(sid);
      }

      // --- Алхмууд ---
      const insStep = db.prepare(
        `INSERT INTO steps (session_id, step_idx, target_mask, targets, result,
                            reaction_ms, wrong_before, t_on_ms)
         VALUES (?,?,?,?,?,?,?,?)`
      );
      const reactions = [];
      let hits = 0;
      let misses = 0;
      steps.forEach((s, i) => {
        const mask = Number(s[0]) || 0;
        const tOn = Number(s[1]) || 0;
        const rt = Number(s[2]) || 0;
        const wrong = Number(s[3]) || 0;
        const hit = Number(s[4]) === 1;
        if (hit) { hits++; reactions.push(rt); } else { misses++; }
        insStep.run(sid, i, mask, maskToButtons(mask).join(','),
                    hit ? 'hit' : 'miss', hit ? rt : null, wrong, tOn);
      });

      // --- Даралтууд ---
      const insPress = db.prepare(
        `INSERT INTO presses (session_id, step_idx, button, is_target, phase,
                              reaction_ms, hold_ms, t_ms)
         VALUES (?,?,?,?,?,?,?,?)`
      );
      const holds = [];
      for (const p of presses) {
        const stepIdx = Number(p[0]) || 0;
        const btn = Number(p[1]) || 0;
        const ok = Number(p[2]) === 1;
        const gap = Number(p[3]) === 1;
        const rt = Number(p[4]) || 0;
        const hold = Number(p[5]) || 0;
        const t = Number(p[6]) || 0;
        // Завсарт дарсан даралтад "реакц" гэдэг утгагүй — NULL
        insPress.run(sid, stepIdx, btn, ok ? 1 : 0, gap ? 'gap' : 'step',
                     gap ? null : rt, hold || null, t);
        if (ok && hold > 0) holds.push(hold);
      }

      // --- Статистик ---
      const sorted = [...reactions].sort((a, b) => a - b);
      const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
      const median = sorted.length
        ? (sorted.length % 2
            ? sorted[(sorted.length - 1) / 2]
            : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2)
        : null;
      const stepsDone = steps.length;

      db.prepare(
        `UPDATE sessions SET
           status=?, rid=COALESCE(rid, ?), source=?, limb=?, ended_at=?, started_at=COALESCE(started_at, ?),
           steps_done=?, hits=?, misses=?, wrong_presses=?, total_ms=?,
           avg_rt_ms=?, median_rt_ms=?, best_rt_ms=?, worst_rt_ms=?, avg_hold_ms=?, accuracy=?
         WHERE id=?`
      ).run(status, rid, source, limbName, endedAt, startedAt,
            stepsDone, hits, misses, Number(m.wrong) || 0, totalMs,
            avg(reactions), median,
            sorted.length ? sorted[0] : null,
            sorted.length ? sorted[sorted.length - 1] : null,
            avg(holds),
            stepsDone ? hits / stepsDone : null,
            sid);

      return { sid, hits, misses, stepsDone, reactions, sorted, holds };
    });

    let res;
    try {
      res = work();
    } catch (e) {
      console.error(`[report] ${deviceId} бичих үед алдаа:`, e.message);
      log({ level: 'error', source: 'device', message: `${deviceId} тайлан бичих алдаа: ${e.message}` });
      return;      // ack ИЛГЭЭХГҮЙ — төхөөрөмж дахин оролдоно
    }

    if (m.ovf) {
      log({ sessionId: res.sid, level: 'warn', source: 'device',
            message: 'Даралтын бүртгэл дүүрсэн — хэсэг даралт тэмдэглэгдээгүй' });
    }

    ack();

    const final = db.prepare(
      `SELECT s.*, p.name AS player_name
         FROM sessions s LEFT JOIN players p ON p.id = s.player_id
        WHERE s.id = ?`
    ).get(res.sid);

    console.log(`[report] ${deviceId} sid=${res.sid} ${source} ${status} ` +
                `${res.hits}/${res.stepsDone} зөв, дундаж ${final.avg_rt_ms?.toFixed(0) ?? '–'}мс`);
    log({ sessionId: res.sid, source: 'device', message:
      `Тайлан хүлээн авлаа (${source}): ${res.hits}/${res.stepsDone} зөв, ${presses.length} даралт` });

    const d = this.devices.get(deviceId);
    if (d) { d.state = 'armed'; d.stepIdx = 0; }

    this.emitToOwner(deviceId, 'session_finished', {
      sessionId: res.sid,
      status,
      source,
      playerName: final.player_name,
      playerId: final.player_id,
      level: final.level,
      limb: final.limb,
      stepsDone: final.steps_done,
      stepsPlanned: final.steps_planned,
      hits: final.hits,
      misses: final.misses,
      wrong: final.wrong_presses,
      avgRt: final.avg_rt_ms,
      bestRt: final.best_rt_ms,
      worstRt: final.worst_rt_ms,
      medianRt: final.median_rt_ms,
      accuracy: final.accuracy,
      totalMs: final.total_ms,
      unassigned: !final.player_id,
    });

    // Суралцагчийн өөрийнх нь дэлгэц рүү ч шинэчлэл
    if (final.player_id) {
      const link = db.prepare('SELECT user_id FROM players WHERE id=?').get(final.player_id);
      if (link?.user_id) this.emitToUser(link.user_id, 'my_session', { sessionId: res.sid });
    }
  }
}

export const hub = new Hub();
export { nowIso };
