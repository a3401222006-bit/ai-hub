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
  return db
}
export function tx(db,fn){
  db.exec('BEGIN IMMEDIATE')
  try{fn();db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}
}
export function event(db,id){
  db.prepare("INSERT INTO events(at,type,thread_id) VALUES(?,'thread.updated',?)").run(Date.now(),id)
}
