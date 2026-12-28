import fs from 'node:fs'
import path from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'

export function uid(){
  return randomUUID().replace(/^.{14}/,()=>{
    const time=Date.now().toString(16).padStart(12,'0')
    return time.slice(0,8)+'-'+time.slice(8)+'-7'
  })
}
export function open(home){
  fs.mkdirSync(home,{recursive:true})
  const db=new DatabaseSync(path.join(home,'hub.db'))
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON')
  if(!db.prepare('PRAGMA user_version').get().user_version)
    db.exec('BEGIN;'+fs.readFileSync(new URL('./schema.sql',import.meta.url),'utf8')+'COMMIT;')
  if(db.prepare('PRAGMA user_version').get().user_version<2)tx(db,()=>{ // 导入线程可能同时打开，进了事务再看一次
    if(db.prepare('PRAGMA user_version').get().user_version<2)db.exec(`
      CREATE TABLE runs (           -- 从总管发出的一轮；和 turns 分开，因为 turns 会随重导删掉重建
        id TEXT PRIMARY KEY, thread_id TEXT NOT NULL REFERENCES threads(id), cwd TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('running','done','interrupted','error')),
        model TEXT, effort TEXT, error TEXT, before_ref TEXT, after_ref TEXT,
        changed_files TEXT NOT NULL DEFAULT '[]', undone_at INTEGER, started_at INTEGER NOT NULL, ended_at INTEGER);
      CREATE INDEX runs_thread ON runs(thread_id,started_at);
      PRAGMA user_version=2;`)
  })
  if(db.prepare('PRAGMA user_version').get().user_version<3)tx(db,()=>{
    if(db.prepare('PRAGMA user_version').get().user_version<3)db.exec(`
    CREATE INDEX IF NOT EXISTS items_tool ON items(tool_name) WHERE kind='tool';
    CREATE INDEX IF NOT EXISTS items_agy ON items(created_at) WHERE tool_name IN ('Bash','PowerShell') AND instr(tool_input,'agy')>0;
    PRAGMA user_version=3;`)
  })
  if(db.prepare('PRAGMA user_version').get().user_version<4)tx(db,()=>{
    if(db.prepare('PRAGMA user_version').get().user_version<4)db.exec('ALTER TABLE runs ADD COLUMN pick TEXT; PRAGMA user_version=4')
  })
  if(db.prepare('PRAGMA user_version').get().user_version<5)tx(db,()=>{
    if(db.prepare('PRAGMA user_version').get().user_version<5){
      db.exec(`
        ALTER TABLE runs ADD COLUMN text TEXT;
        ALTER TABLE runs ADD COLUMN answer TEXT;
        ALTER TABLE runs ADD COLUMN review_id TEXT;
        ALTER TABLE runs ADD COLUMN review_round INTEGER;
        CREATE INDEX runs_review ON runs(review_id) WHERE review_id IS NOT NULL;
        CREATE TABLE reviews(
          id TEXT PRIMARY KEY, thread_id TEXT NOT NULL REFERENCES threads(id), run_id TEXT NOT NULL REFERENCES runs(id),
          status TEXT NOT NULL, round INTEGER NOT NULL DEFAULT 1, reviewer TEXT, opinion TEXT, note TEXT,
          touched INTEGER NOT NULL DEFAULT 0, review_thread TEXT, updated_at INTEGER NOT NULL);
        CREATE INDEX reviews_thread ON reviews(thread_id);
        CREATE TABLE seen(thread_id TEXT PRIMARY KEY REFERENCES threads(id), at INTEGER NOT NULL);
        PRAGMA user_version=5;`)
      db.prepare('INSERT INTO seen SELECT id,? FROM threads').run(Date.now())
    }
  })
  if(db.prepare('PRAGMA user_version').get().user_version<6)tx(db,()=>{
    if(db.prepare('PRAGMA user_version').get().user_version>=6)return
    if(!db.prepare("SELECT 1 FROM pragma_table_info('threads') WHERE name='current_ref'").get())db.exec(`
      ALTER TABLE threads ADD COLUMN current_ref TEXT;
      ALTER TABLE threads ADD COLUMN role TEXT;
      ALTER TABLE natives ADD COLUMN role_key TEXT;
      ALTER TABLE runs ADD COLUMN provider TEXT;
      ALTER TABLE runs ADD COLUMN role TEXT;
      ALTER TABLE runs ADD COLUMN sent INTEGER NOT NULL DEFAULT 1; -- 0 = 启动就失败或被停，话没送到
      UPDATE threads SET current_ref=(SELECT id FROM natives WHERE thread_id=threads.id ORDER BY rowid LIMIT 1);
      UPDATE runs SET provider=(SELECT v.provider FROM threads t JOIN natives v ON v.id=t.current_ref WHERE t.id=runs.thread_id);`)
    db.exec('PRAGMA user_version=6')
  })
  if(db.prepare('PRAGMA user_version').get().user_version<7)tx(db,()=>{
    if(db.prepare('PRAGMA user_version').get().user_version>=7)return
    for(const [table,columns] of [['runs',['unsent TEXT']],['reviews',["kind TEXT NOT NULL DEFAULT 'review'",'question TEXT','role TEXT']]]){
      const names=db.prepare('PRAGMA table_info('+table+')').all().map(c=>c.name)
      for(const column of columns)if(!names.includes(column.split(' ')[0]))db.exec('ALTER TABLE '+table+' ADD COLUMN '+column)
    }
    db.exec('PRAGMA user_version=7')
  })
  if(db.prepare('PRAGMA user_version').get().user_version<8)tx(db,()=>{
    if(db.prepare('PRAGMA user_version').get().user_version>=8)return
    for(const [table,column] of [['threads','grp'],['runs','relay']]){
      if(!db.prepare('PRAGMA table_info('+table+')').all().some(c=>c.name===column))
        db.exec('ALTER TABLE '+table+' ADD COLUMN '+column+' TEXT')
    }
    db.exec('PRAGMA user_version=8')
  })
  if(db.prepare('PRAGMA user_version').get().user_version<9)tx(db,()=>{
    if(db.prepare('PRAGMA user_version').get().user_version>=9)return
    db.exec(`
      CREATE TABLE IF NOT EXISTS compares(id TEXT PRIMARY KEY,question TEXT NOT NULL,images TEXT NOT NULL,cwd TEXT NOT NULL,created_at INTEGER NOT NULL,seen_at INTEGER);
      -- 命令行给出原厂编号之前就要能停，所以这里先放预留的编号。
      CREATE TABLE IF NOT EXISTS compare_members(compare_id TEXT REFERENCES compares(id),provider TEXT,thread_id TEXT UNIQUE NOT NULL,
        picked_at INTEGER,error TEXT,ord INTEGER NOT NULL,PRIMARY KEY(compare_id,provider));
      PRAGMA user_version=9;`)
  })
  if(db.prepare('PRAGMA user_version').get().user_version<10)tx(db,()=>{
    if(db.prepare('PRAGMA user_version').get().user_version>=10)return
    const names=db.prepare('PRAGMA table_info(natives)').all().map(c=>c.name)
    if(!names.includes('usage_offset'))db.exec('ALTER TABLE natives ADD COLUMN usage_offset INTEGER NOT NULL DEFAULT 0')
    if(!names.includes('usage_state'))db.exec('ALTER TABLE natives ADD COLUMN usage_state TEXT')
    db.exec(`
      CREATE TABLE IF NOT EXISTS usage(key TEXT,native_ref TEXT REFERENCES natives(id) ON DELETE CASCADE,
        at INTEGER,model TEXT,effort TEXT,tok_new INTEGER,tok_cache INTEGER,tok_out INTEGER,
        PRIMARY KEY(key,native_ref));
      CREATE INDEX IF NOT EXISTS usage_native ON usage(native_ref,at);
      CREATE INDEX IF NOT EXISTS quotas_time ON quotas(taken_at);
      INSERT OR IGNORE INTO meta VALUES('usage_revision','0');
      -- 会话换了文件夹或来源，统计的归属也要重算
      CREATE TRIGGER IF NOT EXISTS usage_owner AFTER UPDATE OF cwd,parent_native_id,origin ON natives
        WHEN old.cwd IS NOT new.cwd OR old.parent_native_id IS NOT new.parent_native_id OR old.origin IS NOT new.origin
        BEGIN UPDATE meta SET value=value+1 WHERE key='usage_revision'; END;
      PRAGMA user_version=10;`)
  })
  if(db.prepare('PRAGMA user_version').get().user_version<11)tx(db,()=>{
    if(db.prepare('PRAGMA user_version').get().user_version>=11)return
    db.exec(`
      CREATE TABLE IF NOT EXISTS decisions(
        id TEXT PRIMARY KEY, project TEXT, text TEXT NOT NULL, why TEXT NOT NULL DEFAULT '',
        thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL, item_id TEXT, provider TEXT,
        state TEXT NOT NULL DEFAULT 'on' CHECK(state IN ('on','replaced','dropped')),
        replaced_by TEXT REFERENCES decisions(id) ON DELETE SET NULL,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS decisions_project ON decisions(project,created_at);
      CREATE INDEX IF NOT EXISTS decisions_replaced ON decisions(replaced_by) WHERE replaced_by IS NOT NULL;
      PRAGMA user_version=11;`)
  })
  if(db.prepare('PRAGMA user_version').get().user_version<12)tx(db,()=>{
    if(db.prepare('PRAGMA user_version').get().user_version>=12)return
    db.exec(`
      CREATE TABLE IF NOT EXISTS schedules(
        id TEXT PRIMARY KEY, name TEXT NOT NULL, text TEXT NOT NULL, provider TEXT NOT NULL,
        model TEXT, effort TEXT, cwd TEXT NOT NULL, rule TEXT NOT NULL, can_write INTEGER NOT NULL DEFAULT 0,
        limit_min INTEGER NOT NULL DEFAULT 20, state TEXT NOT NULL DEFAULT 'on' CHECK(state IN ('on','paused')),
        paused_why TEXT, fails INTEGER NOT NULL DEFAULT 0, next_at INTEGER,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS schedule_runs(
        id TEXT PRIMARY KEY, schedule_id TEXT NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
        due_at INTEGER NOT NULL, at INTEGER NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('running','done','error','stopped','skipped','missed')),
        thread_id TEXT REFERENCES threads(id) ON DELETE SET NULL, note TEXT);
      CREATE INDEX IF NOT EXISTS schedule_runs_of ON schedule_runs(schedule_id,due_at);
      PRAGMA user_version=12;`)
  })
  // 查询用的索引：不挂 user_version（老版本打开也无妨，缺了只是慢），每次打开只在缺的时候补
  db.exec('CREATE TABLE IF NOT EXISTS trash(thread_id TEXT PRIMARY KEY REFERENCES threads(id),at INTEGER NOT NULL)')
  const have=new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map(r=>r.name))
  for(const [name,on] of Object.entries(INDEXES))if(!have.has(name))db.exec(`CREATE INDEX IF NOT EXISTS ${name} ON ${on}`)
  return db
}
// 会话列表的消息数、短词搜索（按时间倒着找，够 50 条就停）、AI 之间的会话起点和脚本派活查询
const INDEXES={
  items_msg:"items(thread_id) WHERE kind='message'",
  items_msg_time:"items(created_at) WHERE kind='message'",
  items_native_time:'items(native_ref,created_at)',
  items_tool_time:"items(tool_name,created_at) WHERE kind='tool'"
}
export function tx(db,fn){
  db.exec('BEGIN IMMEDIATE')
  try{fn();db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}
}
export function event(db,id){
  db.prepare("INSERT INTO events(at,type,thread_id) VALUES(?,'thread.updated',?)").run(Date.now(),id)
}

export const kept='t.id NOT IN (SELECT thread_id FROM trash)'
