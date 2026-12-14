// ===========================================================================
//  СИМУЛЯТОР — ESP32 төхөөрөмжийг бүрэн дуурайна
//
//  Яг адил: WebSocket КЛИЕНТ болж сервер рүү залгаж, ID + Key-гээр нэвтэрч,
//  `cfg`/`start` хүлээн авч, явцыг `prog`-оор дагуулж, үе дуусмагц бүх
//  хэмжилтийг НЭГ `report` болгож илгээнэ.
//
//  Ажиллуулах:
//     node src/simulator.js
//     node src/simulator.js --url ws://127.0.0.1:8080/ws/device --id RT-51A001
//     node src/simulator.js --skill 0.8 --error 0.12 --improve 0.02
//     node src/simulator.js --offline 2      (2 офлайн үе дараалалд хийгээд upload)
//
//  --id өөр өөр өгвөл хэд хэдэн "хайрцаг" зэрэг ажиллуулж болно.
// ===========================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');

// --------------------------------------------------------------- параметр
const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : def;
};
const flag = (name) => process.argv.includes(`--${name}`);

const URL_ = arg('url', process.env.SIM_URL || 'ws://127.0.0.1:8080/ws/device');
const DEV_ID = arg('id', 'RT-51A001').toUpperCase();
const SKILL = Math.max(0, Math.min(1, Number(arg('skill', 0.75))));
const ERROR_RATE = Math.max(0, Math.min(1, Number(arg('error', 0.1))));
const IMPROVE = Number(arg('improve', 0.015));
const OFFLINE_N = Number(arg('offline', 0));
const QUIET = flag('quiet');

if (!/^RT-[0-9A-F]{6}$/.test(DEV_ID)) {
  console.error(`ID буруу: ${DEV_ID}  (ж: RT-51A001)`);
  process.exit(1);
}

// --- Key-г файлд хадгална (бодит төхөөрөмж NVS-д хадгалдагтай адил) ---
fs.mkdirSync(DATA_DIR, { recursive: true });
const KEY_FILE = path.join(DATA_DIR, `sim-${DEV_ID}.json`);
let KEY;
if (fs.existsSync(KEY_FILE)) {
  KEY = JSON.parse(fs.readFileSync(KEY_FILE, 'utf8')).key;
} else {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  KEY = Array.from(crypto.randomBytes(24), (b) => A[b % A.length]).join('');
  fs.writeFileSync(KEY_FILE, JSON.stringify({ deviceId: DEV_ID, key: KEY }, null, 2));
}

const say = (...a) => { if (!QUIET) console.log(...a); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jitter = (base, spread) => base + (Math.random() - 0.5) * 2 * spread;
const popcount = (m) => { let c = 0; while (m) { c += m & 1; m >>= 1; } return c; };

// --------------------------------------------------------------- төлөв
let ws = null;
let authed = false;
let cfg = null;              // серверээс ирсэн тохиргоо
let seq = [];
let running = false;
let abort = false;
let sessionNo = 0;           // сайжралтыг бодоход
const queue = [];            // офлайн дараалал (report JSON)
let awaitingAck = false;

// --------------------------------------------------------------- тоглолт
/** Нэг алхмын реакцийн хугацааг "хүний" байдлаар үүсгэнэ. */
function reactionFor(mask) {
  const n = popcount(mask);
  // Суралцсан байдал + үе бүрт бага зэрэг сайжирна
  const skill = Math.min(0.98, SKILL + sessionNo * IMPROVE);
  let base = 760 - skill * 420;            // 760мс (мэдэхгүй) → 340мс (сайн)
  if (n > 1) base += 150;                  // хос дарахад удаан
  // Хөлөөр дарах нь гараас ~80мс удаан
  if (mask & 0b11110000) base += 80;
  return Math.max(120, Math.round(jitter(base, base * 0.22)));
}

/** Нэг үеийг "тоглож" бүх хэмжилтийг бүртгэнэ. */
async function playSession(sid, offline) {
  running = true;
  abort = false;
  const t0 = Date.now();
  const steps = [];
  const presses = [];
  let wrongTotal = 0;

  const el = () => Date.now() - t0;

  await sleep(cfg.countdownMs);

  for (let i = 0; i < seq.length && !abort; i++) {
    if (i > 0) await sleep(cfg.gapMs);
    if (abort) break;

    const mask = seq[i];
    const tOn = el();

    // Явцын дохио — ЦАГГҮЙ, бодит firmware-тэй адил
    if (!offline && authed) {
      send({ t: 'prog', i, n: seq.length, mask, cue: cfg.lights ? 'light' : 'sound' });
    }

    const targets = [];
    for (let b = 0; b < 8; b++) if ((mask >> b) & 1) targets.push(b);

    let wrongHere = 0;
    let elapsed = 0;

    // Буруу даралтууд — цаг зогсохгүй
    while (Math.random() < ERROR_RATE && wrongHere < 3) {
      const pool = [];
      for (let b = 0; b < 8; b++) if (!targets.includes(b)) pool.push(b);
      const bad = pool[Math.floor(Math.random() * pool.length)];
      const at = Math.round(jitter(220, 90));
      elapsed += at;
      wrongHere++;
      wrongTotal++;
      presses.push([i, bad, 0, 0, elapsed, Math.round(jitter(90, 30)), tOn + elapsed]);
      await sleep(at);
      if (abort) break;
    }
    if (abort) break;

    // Зөв даралт(ууд)
    const rt = reactionFor(mask) + elapsed;
    await sleep(rt - elapsed);
    if (abort) break;

    targets.forEach((b, k) => {
      // Хос дарахад хоёр товч хэдэн мс зөрж дарагдана
      const own = k === 0 ? rt : rt + Math.round(jitter(25, 18));
      presses.push([i, b, 1, 0, own, Math.round(jitter(110, 40)), tOn + own]);
    });

    steps.push([mask, tOn, rt, wrongHere, 1]);
    await sleep(Math.round(jitter(110, 40)));      // товч суллах
  }

  const totalMs = el();
  running = false;
  sessionNo++;

  const report = {
    t: 'report',
    rid: crypto.randomBytes(6).toString('hex').toUpperCase(),
    dev: DEV_ID,
    sid: offline ? 0 : sid,
    src: offline ? 'offline' : 'online',
    fin: abort ? 'aborted' : 'completed',
    ts: Math.floor(Date.now() / 1000),
    lv: cfg.level,
    mode: cfg.mode,
    limb: cfg.limb,
    cue: cfg.lights ? 'light' : 'sound',
    player: cfg.player || 0,
    n: seq.length,
    done: steps.length,
    totalMs,
    cdMs: cfg.countdownMs,
    gapMs: cfg.gapMs,
    toMs: cfg.timeoutMs,
    wrong: wrongTotal,
    ovf: 0,
    steps,
    presses,
  };

  const avg = steps.length
    ? Math.round(steps.reduce((a, s) => a + s[2], 0) / steps.length) : 0;
  say(`  ↳ ${steps.length}/${seq.length} алхам, дундаж ${avg}мс, буруу ${wrongTotal}` +
      `${offline ? '  (ОФЛАЙН)' : ''}`);

  if (offline || !authed) {
    queue.push(report);
    say(`  ↳ дараалалд хадгаллаа (${queue.length} хүлээж байна)`);
  } else {
    sendReport(report);
  }
}

// --------------------------------------------------------------- дамжуулалт
function send(obj) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
}

let inflight = null;
function sendReport(rep) {
  inflight = rep;
  awaitingAck = true;
  const json = JSON.stringify(rep);
  say(`  ↳ тайлан илгээж байна (${(json.length / 1024).toFixed(1)} KB)`);
  send(rep);
}

function drainQueue() {
  if (awaitingAck || running || !authed || !queue.length) return;
  sendReport(queue[0]);
}

// --------------------------------------------------------------- холболт
function connect() {
  say(`[sim] ${DEV_ID} → ${URL_}`);
  ws = new WebSocket(URL_);

  ws.on('open', () => {
    say('[sim] холбогдлоо, нэвтрэлт илгээж байна');
    send({
      t: 'hello', dev: DEV_ID, key: KEY, fw: '3.0.0-sim',
      ip: '127.0.0.1', rssi: -48, queued: queue.length, btns: 8,
    });
  });

  ws.on('message', async (raw) => {
    let m;
    try { m = JSON.parse(raw.toString()); } catch { return; }

    switch (m.t) {
      case 'auth_ok':
        authed = true;
        say(`[sim] нэвтэрлээ.  холбогдсон=${m.claimed}  нэр=${m.name || '—'}`);
        if (!m.claimed) {
          console.log('');
          console.log('  ┌─────────────────────────────────────────────────────┐');
          console.log('  │  Төхөөрөмж аккаунтад ХОЛБОГДООГҮЙ байна.            │');
          console.log('  │  Багшийн хуудсан дээр доорхыг оруулна уу:           │');
          console.log('  └─────────────────────────────────────────────────────┘');
          console.log(`     ID  : ${DEV_ID}`);
          console.log(`     KEY : ${KEY}`);
          console.log('');
        }
        send({ t: 'state', s: 'idle', i: 0, n: 0, sid: 0, q: queue.length });
        setTimeout(drainQueue, 500);
        if (OFFLINE_N > 0) runOfflineBatch();
        break;

      case 'error':
        console.error(`[sim] СЕРВЕРИЙН АЛДАА: ${m.msg}`);
        if (m.msg === 'bad-key') {
          console.error('       data/sim-*.json файлыг устгаад дахин үзнэ үү,');
          console.error('       эсвэл сервер дээрх төхөөрөмжийн бүртгэлийг шалгана уу.');
        }
        break;

      case 'cfg': {
        cfg = {
          level: m.level ?? 1,
          mode: m.mode ?? 0,
          limb: m.limb ?? 0,
          gapMs: m.gapMs ?? 400,
          timeoutMs: m.timeoutMs ?? 0,
          countdownMs: m.countdownMs ?? 3000,
          lights: m.lights !== false,
          player: m.player ?? 0,
        };
        seq = Array.isArray(m.seq) ? m.seq.map(Number) : [];
        say(`[sim] cfg: түвшин ${cfg.level}, ${seq.length} алхам, ` +
            `mode=${cfg.mode} limb=${cfg.limb} ${cfg.lights ? 'ГЭРЭЛ' : 'ДУУ'}`);
        send({ t: 'cfg_ok', steps: seq.length });
        send({ t: 'state', s: seq.length ? 'armed' : 'idle', i: 0, n: seq.length, sid: 0 });
        break;
      }

      case 'start':
        if (!seq.length) { send({ t: 'error', msg: 'no-config' }); break; }
        if (running) { send({ t: 'error', msg: 'busy' }); break; }
        say(`[sim] ▶ эхэллээ (sid=${m.sid})`);
        send({ t: 'state', s: 'countdown', i: 0, n: seq.length, sid: m.sid });
        playSession(m.sid, false);
        break;

      case 'stop':
        if (running) { abort = true; say('[sim] ■ таслагдлаа'); }
        break;

      case 'test':
        say(`[sim] реле тест: маск=${m.mask} ${m.ms}мс`);
        await sleep(m.ms || 400);
        send({ t: 'test_ok', mask: m.mask });
        break;

      case 'report_ok':
        say('[sim] ✓ сервер тайланг баталлаа');
        if (inflight && queue[0] === inflight) queue.shift();
        inflight = null;
        awaitingAck = false;
        send({ t: 'state', s: 'armed', i: 0, n: seq.length, sid: 0, q: queue.length });
        setTimeout(drainQueue, 300);
        break;

      case 'claimed':
        say(`[sim] ✓ аккаунтад холбогдлоо: ${m.name}`);
        break;

      case 'unclaimed':
        say('[sim] бүртгэлээс хасагдлаа');
        break;

      default:
        break;
    }
  });

  ws.on('close', () => {
    authed = false;
    awaitingAck = false;
    if (inflight && !queue.includes(inflight)) queue.unshift(inflight);
    inflight = null;
    say('[sim] салсан, 3 секундын дараа дахин холбогдоно');
    setTimeout(connect, 3000);
  });

  ws.on('error', (e) => say(`[sim] холболтын алдаа: ${e.message}`));
}

/** Сүлжээгүй байх үеийг дуурайж, хэд хэдэн үеийг дараалалд хийнэ. */
async function runOfflineBatch() {
  if (!cfg) {
    cfg = { level: 1, mode: 0, limb: 0, gapMs: 400, timeoutMs: 0, countdownMs: 500, lights: true, player: 0 };
    seq = Array.from({ length: 12 }, () => 1 << Math.floor(Math.random() * 4));
  }
  say(`[sim] ${OFFLINE_N} офлайн үе үүсгэж байна...`);
  for (let i = 0; i < OFFLINE_N; i++) await playSession(0, true);
  drainQueue();
}

// Heartbeat
setInterval(() => {
  if (authed) send({ t: 'hb', up: Math.floor(process.uptime()), rssi: -48, q: queue.length, heap: 180000 });
}, 15000).unref();

console.log('');
console.log(`  СИМУЛЯТОР  ${DEV_ID}`);
console.log(`  Key        ${KEY}`);
console.log(`  Сервер     ${URL_}`);
console.log(`  Чадвар ${SKILL}  алдаа ${ERROR_RATE}  сайжралт ${IMPROVE}/үе`);
console.log('');
connect();

process.on('SIGINT', () => { say('\n[sim] зогслоо'); process.exit(0); });
