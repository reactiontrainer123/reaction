-- ===========================================================================
--  Reaction Trainer  --  SQLite schema
-- ===========================================================================

PRAGMA foreign_keys = ON;

-- --- Тоглогчид (урьдчилан үүсгэгддэг) --------------------------------------
CREATE TABLE IF NOT EXISTS players (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT    NOT NULL UNIQUE,
  team        TEXT,
  note        TEXT,
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now','localtime'))
);

-- --- Хадгалсан тохиргоо (preset) -------------------------------------------
CREATE TABLE IF NOT EXISTS presets (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT    NOT NULL UNIQUE,
  level       INTEGER NOT NULL,
  mode        TEXT    NOT NULL,
  pattern     TEXT    NOT NULL,
  steps       INTEGER NOT NULL,
  gap_ms      INTEGER NOT NULL,
  timeout_ms  INTEGER NOT NULL,
  custom_seq  TEXT,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now','localtime'))
);

-- --- Тоглолт (нэг үе) -------------------------------------------------------
CREATE TABLE IF NOT EXISTS sessions (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  level          INTEGER NOT NULL,
  mode           TEXT    NOT NULL,           -- single | pair | mixed
  pattern        TEXT    NOT NULL,           -- random | rotate | custom
  steps_planned  INTEGER NOT NULL,
  gap_ms         INTEGER NOT NULL,
  timeout_ms     INTEGER NOT NULL,
  countdown_ms   INTEGER NOT NULL DEFAULT 3000,
  cue_mode       TEXT    NOT NULL DEFAULT 'light',  -- light | sound
  seq_json       TEXT    NOT NULL,           -- [[0],[1,2],...]
  status         TEXT    NOT NULL,           -- prepared | running | completed | aborted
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
  accuracy       REAL                        -- 0..1
);
CREATE INDEX IF NOT EXISTS idx_sessions_player ON sessions(player_id, created_at);
CREATE INDEX IF NOT EXISTS idx_sessions_level  ON sessions(level);

-- --- Алхам бүрийн үр дүн ----------------------------------------------------
CREATE TABLE IF NOT EXISTS steps (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id   INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  step_idx     INTEGER NOT NULL,
  target_mask  INTEGER NOT NULL,
  targets      TEXT    NOT NULL,             -- "0" эсвэл "1,3"
  result       TEXT    NOT NULL,             -- hit | miss
  reaction_ms  INTEGER,                      -- гэрэл ассанаас зөв даралт хүртэл
  wrong_before INTEGER NOT NULL DEFAULT 0,   -- энэ алхамд гарсан буруу даралт
  t_on_ms      INTEGER,                      -- үе эхэлснээс хойшхи хугацаа
  created_at   TEXT    NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_steps_session ON steps(session_id, step_idx);

-- --- Товч даралт бүрийн дэлгэрэнгүй лог ------------------------------------
CREATE TABLE IF NOT EXISTS presses (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id   INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  step_idx     INTEGER NOT NULL,
  button       INTEGER NOT NULL,             -- 0..3
  is_target    INTEGER NOT NULL,             -- 1 = зөв товч
  phase        TEXT    NOT NULL,             -- step | gap
  reaction_ms  INTEGER,                      -- гэрэл ассанаас хойш дарсан хугацаа
  hold_ms      INTEGER,                      -- дарж барьсан хугацаа
  t_ms         INTEGER,                      -- үе эхэлснээс хойш
  created_at   TEXT    NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_presses_session ON presses(session_id, step_idx);
CREATE INDEX IF NOT EXISTS idx_presses_button  ON presses(session_id, button);

-- --- Системийн лог ----------------------------------------------------------
CREATE TABLE IF NOT EXISTS event_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id  INTEGER REFERENCES sessions(id) ON DELETE CASCADE,
  ts          TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
  level       TEXT    NOT NULL DEFAULT 'info',   -- info | warn | error
  source      TEXT    NOT NULL,                  -- device | server | ui
  message     TEXT    NOT NULL,
  data_json   TEXT
);
CREATE INDEX IF NOT EXISTS idx_log_session ON event_log(session_id, id);

-- ===========================================================================
--  v3: аккаунт, төхөөрөмжийн бүртгэл
-- ===========================================================================

-- --- Хэрэглэгч: багш ба суралцагч ------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  role        TEXT    NOT NULL,              -- teacher | student
  login       TEXT    NOT NULL UNIQUE,       -- багш: и-мэйл, суралцагч: нэвтрэх код
  pass_hash   TEXT,                          -- scrypt$salt$hash (суралцагчид NULL)
  name        TEXT    NOT NULL,
  teacher_id  INTEGER REFERENCES users(id) ON DELETE CASCADE,  -- суралцагчийн багш
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
  last_login  TEXT
);
CREATE INDEX IF NOT EXISTS idx_users_teacher ON users(teacher_id, role);

-- --- Нэвтрэлтийн сесс (cookie) ---------------------------------------------
CREATE TABLE IF NOT EXISTS auth_sessions (
  sid         TEXT    PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
  expires_at  TEXT    NOT NULL,
  ua          TEXT
);
CREATE INDEX IF NOT EXISTS idx_auth_user ON auth_sessions(user_id);

-- --- Төхөөрөмжүүд ----------------------------------------------------------
--  Нэг төхөөрөмж НЭГ Л аккаунтад холбогдоно. Өөр хүн холбохыг хүсвэл
--  эхний эзэмшигч заавал бүртгэлээсээ устгах ёстой (owner_id = NULL).
CREATE TABLE IF NOT EXISTS devices (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id   TEXT    NOT NULL UNIQUE,       -- "RT-A1B2C3" (MAC-аас, өөрчлөгдөхгүй)
  key_hash    TEXT    NOT NULL,              -- төхөөрөмжийн Key, scrypt-ээр
  owner_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  name        TEXT,                          -- эзэмшигчийн өгсөн нэр
  fw          TEXT,
  btn_count   INTEGER NOT NULL DEFAULT 8,
  last_seen   TEXT,
  last_ip     TEXT,
  last_rssi   INTEGER,
  claimed_at  TEXT,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_devices_owner ON devices(owner_id);
