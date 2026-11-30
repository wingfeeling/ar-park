-- Cloudflare D1 資料表
CREATE TABLE IF NOT EXISTS users (
  uid         TEXT PRIMARY KEY,      -- Firebase 使用者 ID
  email       TEXT,
  nickname    TEXT NOT NULL,
  gender      TEXT,                  -- male / female / other
  height_cm   REAL,
  weight_kg   REAL,
  created_at  INTEGER NOT NULL,      -- 毫秒時間戳
  updated_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS runs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  uid          TEXT NOT NULL,
  course_id    TEXT NOT NULL,
  success      INTEGER NOT NULL,     -- 1 成功 / 0 失敗
  duration_s   REAL,
  distance_m   REAL,
  crouches     INTEGER,
  jumps        INTEGER,
  climb_m      REAL,
  calories     REAL,
  hearts_left  INTEGER,
  mode         TEXT,                 -- ar / preview
  created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_runs_uid_time ON runs (uid, created_at);
