-- ai-hub 统一数据格式 v1（第一期）。说明见 ../DATA-FORMAT.md
-- 自己生成的 id 用带时间序的全局唯一 ID（ULID / UUIDv7），时间一律 UTC 毫秒整数。
PRAGMA user_version = 1;

CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);  -- 如 events_pruned_to：事件已清到哪个 seq
INSERT INTO meta VALUES ('events_pruned_to','0');

CREATE TABLE threads (            -- 界面上看到的一个会话
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'single' CHECK (kind IN ('single','group','compare')),
  title TEXT, title_by_user INTEGER NOT NULL DEFAULT 0,
  project TEXT,                   -- 项目名；每台电脑的实际路径放设置里
  parent_thread_id TEXT REFERENCES threads(id), fork_item_id TEXT,
  pinned INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
  tags TEXT NOT NULL DEFAULT '[]', machine TEXT NOT NULL,
  created_at INTEGER, updated_at INTEGER,
  CHECK (fork_item_id IS NULL OR parent_thread_id IS NOT NULL),
  FOREIGN KEY (parent_thread_id, fork_item_id) REFERENCES items(thread_id, id)  -- 分叉点必须在父会话里
);
CREATE TABLE natives (            -- 原厂会话；一个 thread 可挂多个（换 AI、群聊）
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id),
  provider TEXT NOT NULL,         -- claude / codex / antigravity
  origin TEXT NOT NULL,           -- app / ask_gpt / subagent / hub …，决定默认显不显示
  native_id TEXT NOT NULL, machine TEXT NOT NULL,
  parent_native_id TEXT,          -- 子 agent 属于哪个原厂会话
  path TEXT, cwd TEXT,
  read_offset INTEGER NOT NULL DEFAULT 0, head_hash TEXT,
  cursor_state TEXT NOT NULL DEFAULT '{}',  -- 读到一半时的状态（当前轮次等），重启后接着用
  adapter_version INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','detached','missing')),
  UNIQUE (provider, native_id, machine), UNIQUE (thread_id, id)
);
CREATE TABLE turns (              -- 用户发一次话到 AI 停下；选档、快照、用量、打断都挂这里
  id TEXT PRIMARY KEY,
  native_ref TEXT NOT NULL REFERENCES natives(id), native_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','running','done','interrupted','error','unknown')),
  model TEXT, effort TEXT, route_reason TEXT,
  tokens_in INTEGER, tokens_out INTEGER,
  context_used INTEGER, context_limit INTEGER,  -- 最近一次读数；没有就显示未知
  started_at INTEGER, ended_at INTEGER,
  UNIQUE (native_ref, native_key), UNIQUE (native_ref, id)
);
CREATE TABLE items (              -- 对话里的一条：发言、思考、工具调用、提示
  n INTEGER PRIMARY KEY,          -- 只给全文搜索当行号
  id TEXT NOT NULL UNIQUE,
  thread_id TEXT NOT NULL REFERENCES threads(id),
  native_ref TEXT, native_key TEXT, turn_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('message','thinking','tool','notice','unknown')),
  author TEXT NOT NULL,           -- user / claude / codex / antigravity / system / peer（别的会话来信）
  text TEXT, tool_name TEXT, tool_status TEXT, tool_input TEXT, tool_output TEXT,
  truncated INTEGER NOT NULL DEFAULT 0,
  raw_offset INTEGER,             -- 在原文件的字节位置，点「看全文」时回去取
  output_offset INTEGER,          -- 工具结果所在行（常和调用不在同一行）
  extra TEXT, created_at INTEGER,
  ord INTEGER NOT NULL,           -- 会话内的显示顺序，写入时递增，重读不变
  UNIQUE (native_ref, native_key), UNIQUE (thread_id, ord), UNIQUE (thread_id, id),
  CHECK (turn_id IS NULL OR native_ref IS NOT NULL),
  FOREIGN KEY (thread_id, native_ref) REFERENCES natives(thread_id, id),
  FOREIGN KEY (native_ref, turn_id) REFERENCES turns(native_ref, id)
);
CREATE TABLE quotas (
  id TEXT PRIMARY KEY, provider TEXT NOT NULL, pool TEXT NOT NULL,
  used_pct REAL, resets_at INTEGER, taken_at INTEGER NOT NULL,
  source_key TEXT NOT NULL UNIQUE -- 防重读时重复记；数值没变就不记
);
CREATE TABLE snapshots (
  id TEXT PRIMARY KEY, turn_id TEXT NOT NULL REFERENCES turns(id), project_path TEXT NOT NULL,
  ref TEXT NOT NULL, changed_files TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL, expires_at INTEGER
);
CREATE TABLE events (             -- 界面实时更新用；断线后按 seq 补，只留 7 天；
-- 客户端的 seq 小于 meta.events_pruned_to 时，整页重新加载
  seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL,
  type TEXT NOT NULL, thread_id TEXT, ref_id TEXT, payload TEXT
);
-- 只索引发言。trigram 能搜中文，但至少要 3 个字；更短的用 LIKE
CREATE VIEW messages AS SELECT n, text FROM items WHERE kind='message';
CREATE VIRTUAL TABLE items_fts USING fts5(text, content='messages', content_rowid='n', tokenize='trigram');
CREATE TRIGGER items_ai AFTER INSERT ON items WHEN new.kind='message' BEGIN
  INSERT INTO items_fts(rowid,text) VALUES (new.n,new.text); END;
CREATE TRIGGER items_ad AFTER DELETE ON items WHEN old.kind='message' BEGIN
  INSERT INTO items_fts(items_fts,rowid,text) VALUES('delete',old.n,old.text); END;
CREATE TRIGGER items_au1 AFTER UPDATE OF kind,text ON items WHEN old.kind='message' BEGIN
  INSERT INTO items_fts(items_fts,rowid,text) VALUES('delete',old.n,old.text); END;
CREATE TRIGGER items_au2 AFTER UPDATE OF kind,text ON items WHEN new.kind='message' BEGIN
  INSERT INTO items_fts(rowid,text) VALUES (new.n,new.text); END;
