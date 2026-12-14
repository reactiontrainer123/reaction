import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const DB_FILE = process.env.DB_FILE || path.join(DATA_DIR, 'trainer.db');

fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });

export const db = new Database(DB_FILE);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
db.exec(schema);

/**
 * Хуучин өгөгдлийн санд дутуу баганыг нэмнэ.
 * (CREATE TABLE IF NOT EXISTS нь байгаа хүснэгтийг өөрчилдөггүй тул)
 */
function ensureColumn(table, column, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
    console.log(`[db] ${table}.${column} багана нэмэгдлээ`);
  }
}
ensureColumn('sessions', 'cue_mode', "cue_mode TEXT NOT NULL DEFAULT 'light'");

// --- v3 миграци ------------------------------------------------------------
// Тоглогч одоо багшид харьяалагдана, мөн суралцагчийн аккаунттай холбогдож болно.
ensureColumn('players', 'owner_id', 'owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE');
ensureColumn('players', 'user_id',  'user_id  INTEGER REFERENCES users(id) ON DELETE SET NULL');

// Тоглолт аль төхөөрөмж дээр, ямар мөчөөр, онлайн/офлайн эсэхийг бүртгэнэ.
ensureColumn('sessions', 'owner_id',  'owner_id  INTEGER REFERENCES users(id) ON DELETE CASCADE');
ensureColumn('sessions', 'device_id', 'device_id TEXT');
ensureColumn('sessions', 'limb',      "limb TEXT NOT NULL DEFAULT 'hand'");   // hand | foot | both
ensureColumn('sessions', 'source',    "source TEXT NOT NULL DEFAULT 'online'"); // online | offline
ensureColumn('sessions', 'rid',       'rid TEXT');   // төхөөрөмжийн тайлангийн дугаар

// Төхөөрөмж ижил тайланг дахин илгээвэл (ack алдагдсан бол) давхардахгүй.
db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_rid
         ON sessions(device_id, rid) WHERE rid IS NOT NULL`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_sessions_owner ON sessions(owner_id, created_at)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_players_owner  ON players(owner_id)`);

// ---------------------------------------------------------------------------
//  Хүснэгт дахин барих миграци
//  SQLite нь CHECK/UNIQUE/NOT NULL хязгаарлалтыг ALTER TABLE-ээр өөрчилдөггүй
//  тул хуучин бүтэцтэй хүснэгтийг шинээр барьж өгөгдлийг нь зөөнө.
// ---------------------------------------------------------------------------
function tableSql(name) {
  const r = db.prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name=?`).get(name);
  return r ? r.sql : '';
}

function rebuild(name, createSql, columns) {
  const cols = columns.join(', ');
  db.pragma('foreign_keys = OFF');
  const run = db.transaction(() => {
    db.exec(createSql.replace(`CREATE TABLE IF NOT EXISTS ${name}`, `CREATE TABLE ${name}__new`));
    db.exec(`INSERT INTO ${name}__new (${cols}) SELECT ${cols} FROM ${name}`);
    db.exec(`DROP TABLE ${name}`);
    db.exec(`ALTER TABLE ${name}__new RENAME TO ${name}`);
  });
  run();
  db.pragma('foreign_keys = ON');
  console.log(`[db] ${name} хүснэгтийг шинэ бүтцээр дахин барилаа`);
}

// 1) players.name — өмнө нь БҮХ СИСТЕМД давтагдашгүй байсан.
//    Одоо багш тус бүрт давтагдашгүй байхад хангалттай.
if (/name\s+TEXT\s+NOT NULL\s+UNIQUE/i.test(tableSql('players'))) {
  rebuild('players', `
    CREATE TABLE IF NOT EXISTS players (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id    INTEGER REFERENCES users(id) ON DELETE CASCADE,
      user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
      name        TEXT    NOT NULL,
      team        TEXT,
      note        TEXT,
      active      INTEGER NOT NULL DEFAULT 1,
      created_at  TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
      UNIQUE(owner_id, name)
    )`,
    ['id', 'owner_id', 'user_id', 'name', 'team', 'note', 'active', 'created_at']);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_players_owner ON players(owner_id)`);
}

// 2) sessions.player_id — офлайн тоглолт эзэнгүй ирж болох тул NULL зөвшөөрнө
//    (багш дараа нь хэний тоглолт болохыг онооно).
if (/player_id\s+INTEGER\s+NOT NULL/i.test(tableSql('sessions'))) {
  rebuild('sessions', `
    CREATE TABLE IF NOT EXISTS sessions (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id       INTEGER REFERENCES users(id) ON DELETE CASCADE,
      player_id      INTEGER REFERENCES players(id) ON DELETE SET NULL,
      device_id      TEXT,
      level          INTEGER NOT NULL,
      mode           TEXT    NOT NULL,
      limb           TEXT    NOT NULL DEFAULT 'hand',
      pattern        TEXT    NOT NULL,
      steps_planned  INTEGER NOT NULL,
      gap_ms         INTEGER NOT NULL,
      timeout_ms     INTEGER NOT NULL,
      countdown_ms   INTEGER NOT NULL DEFAULT 3000,
      cue_mode       TEXT    NOT NULL DEFAULT 'light',
      source         TEXT    NOT NULL DEFAULT 'online',
      rid            TEXT,
      seq_json       TEXT    NOT NULL,
      status         TEXT    NOT NULL,
      created_at     TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
      started_at     TEXT,
      ended_at       TEXT,
      steps_done     INTEGER NOT NULL DEFAULT 0,
      hits           INTEGER NOT NULL DEFAULT 0,
      misses         INTEGER NOT NULL DEFAULT 0,
      wrong_presses  INTEGER NOT NULL DEFAULT 0,
      total_ms       INTEGER,
      avg_rt_ms      REAL,
      median_rt_ms   REAL,
      best_rt_ms     INTEGER,
      worst_rt_ms    INTEGER,
      avg_hold_ms    REAL,
      accuracy       REAL
    )`,
    ['id', 'owner_id', 'player_id', 'device_id', 'level', 'mode', 'limb', 'pattern',
     'steps_planned', 'gap_ms', 'timeout_ms', 'countdown_ms', 'cue_mode', 'source', 'rid',
     'seq_json', 'status', 'created_at', 'started_at', 'ended_at', 'steps_done', 'hits',
     'misses', 'wrong_presses', 'total_ms', 'avg_rt_ms', 'median_rt_ms', 'best_rt_ms',
     'worst_rt_ms', 'avg_hold_ms', 'accuracy']);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_sessions_player ON sessions(player_id, created_at)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_sessions_level  ON sessions(level)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_sessions_owner  ON sessions(owner_id, created_at)`);
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_rid
           ON sessions(device_id, rid) WHERE rid IS NOT NULL`);
}

// Эзэнгүй үлдсэн тоглогчдыг (v2-оос) хамгийн эхний багшид шилжүүлнэ.
export function adoptOrphans() {
  const t = db.prepare(`SELECT id FROM users WHERE role='teacher' ORDER BY id LIMIT 1`).get();
  if (!t) return 0;
  const r1 = db.prepare('UPDATE players  SET owner_id=? WHERE owner_id IS NULL').run(t.id);
  const r2 = db.prepare(`UPDATE sessions SET owner_id=?
                         WHERE owner_id IS NULL`).run(t.id);
  const n = r1.changes + r2.changes;
  if (n) console.log(`[db] ${r1.changes} тоглогч, ${r2.changes} тоглолтыг эхний багшид холболоо`);
  return n;
}

export function log({ sessionId = null, level = 'info', source = 'server', message, data = null }) {
  db.prepare(
    `INSERT INTO event_log (session_id, level, source, message, data_json)
     VALUES (?,?,?,?,?)`
  ).run(sessionId, level, source, message, data ? JSON.stringify(data) : null);
}

export { DB_FILE };
