import fs from 'node:fs'
import path from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {directory,summary,settingsCopy} from './backup.mjs'
import {open,VERSION} from './db.mjs'

export const marker=home=>path.join(home,'restore.json')
const members=['hub.db','hub.db-wal','hub.db-shm']

export function requestRestore(home,file){
  const entry=summary(home).files.find(f=>f.file===file)
  if(!entry)return false
  const target=marker(home)
  fs.writeFileSync(target+'.tmp',JSON.stringify(entry))
  fs.renameSync(target+'.tmp',target)
  return true
}

export const cancelRestore=home=>fs.rmSync(marker(home),{force:true})

function verify(file){
  if(fs.statSync(file).size<100)throw new Error()
  const db=new DatabaseSync(file,{readOnly:true})
  try{
    const rows=db.prepare('PRAGMA quick_check').all()
    if(rows.length!==1||rows[0].quick_check!=='ok')throw new Error()
    const version=db.prepare('PRAGMA user_version').get().user_version
    if(version>VERSION)
      throw Object.assign(new Error(),{code:'newer_db'})
    if(version<1||!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='threads'").get())throw new Error()
  }finally{db.close()}
}

// 只在主线程拿到独占锁后调用。先领走标记，导入线程和下次启动都不会再执行。
export function openRestored(home,install=fs.renameSync){
  const pending=marker(home),used=pending+'.used'
  const saved=path.join(home,'before-restore')
  let previous=saved+'.old'
  // used 还在，说明上次换到一半断电。旧库已挪走、新库没放上时先放回去，不然会开出一个空库
  if(fs.existsSync(used)){
    const live=path.join(home,'hub.db'),settings=path.join(home,'settings.json')
    // 临时库已改名但设置还没装上时，只能续装同一次校验过的设置
    const id=fs.readFileSync(used,'utf8')
    if(fs.existsSync(live)&&!fs.existsSync(settings)){
      const stage=/^restore-\w{6}$/.test(id)?path.join(home,id):null
      if(stage&&!fs.existsSync(path.join(stage,'hub.db'))&&fs.existsSync(path.join(stage,'settings.json')))
        fs.renameSync(path.join(stage,'settings.json'),settings)
      else if(fs.existsSync(path.join(saved,'hub.db'))&&fs.existsSync(path.join(saved,'settings.json'))){
        // 老版本没有记临时目录，整组退回才不会混用两份
        for(const name of members)fs.rmSync(path.join(home,name),{force:true})
      }
    }
    const group=fs.existsSync(live)?[]:['hub.db-wal','hub.db-shm','settings.json','hub.db']
    for(const name of group)
      if(!fs.existsSync(path.join(home,name))&&fs.existsSync(path.join(saved,name)))fs.renameSync(path.join(saved,name),path.join(home,name))
    for(const name of fs.readdirSync(home))if(/^restore-\w{6}$/.test(name))fs.rmSync(path.join(home,name),{recursive:true,force:true})
    fs.rmSync(used,{force:true})
  }
  if(!fs.existsSync(pending))return {db:open(home)}
  const moved=[],live=path.join(home,'hub.db')
  let stage,installed=false,rotated=false,created=false,db,restored,settingsInstalled=false
  let reason='无法读取恢复请求。'
  try{
    try{fs.renameSync(pending,used)}catch(e){
      fs.rmSync(pending,{force:true})
      throw e
    }
    const {file,size,at}=JSON.parse(fs.readFileSync(used,'utf8'))
    reason='所选备份已被移动或替换。'
    if(!summary(home).files.some(f=>f.file===file&&f.size===size&&f.at===at))throw new Error()
    stage=fs.mkdtempSync(path.join(home,'restore-'))
    const copy=path.join(stage,'hub.db')
    reason='无法复制备份，请检查磁盘空间和文件权限。'
    fs.copyFileSync(path.join(directory(home),file),copy)
    reason='备份损坏或无法读取。'
    verify(copy)
    const settings=settingsCopy(home,file),group=[...members]
    if(fs.existsSync(settings)){
      reason='备份中的设置无法读取。'
      fs.copyFileSync(settings,path.join(stage,'settings.json'))
      JSON.parse(fs.readFileSync(path.join(stage,'settings.json'),'utf8').replace(/^\uFEFF/,''))
      group.push('settings.json')
    }
    reason='无法存档或替换数据库，请检查磁盘空间和文件权限。'
    try{fs.rmSync(previous,{recursive:true,force:true})}
    catch{previous+='-'+path.basename(stage)}
    if(fs.existsSync(saved)){
      fs.renameSync(saved,previous)
      rotated=true
    }
    fs.mkdirSync(saved)
    created=true
    for(const name of group){
      const source=path.join(home,name)
      if(!fs.existsSync(source))continue
      fs.renameSync(source,path.join(saved,name))
      moved.push(name)
    }
    fs.writeFileSync(used,path.basename(stage))
    install(copy,live)
    installed=true
    if(group.includes('settings.json')){
      fs.renameSync(path.join(stage,'settings.json'),path.join(home,'settings.json'))
      settingsInstalled=true
    }
    restored={file,at,id:path.basename(stage)}
    reason='无法打开恢复后的数据库。'
    db=open(home)
  }catch(e){
    // 新库可能已生成自己的 WAL，先移开，再按原名放回整组。
    if(installed)for(const name of members){
      const source=path.join(home,name)
      if(fs.existsSync(source))fs.renameSync(source,path.join(stage,'failed-'+name))
    }
    if(settingsInstalled)fs.renameSync(path.join(home,'settings.json'),path.join(stage,'settings.json'))
    for(const name of moved.reverse())fs.renameSync(path.join(saved,name),path.join(home,name))
    if(created)fs.rmdirSync(saved)
    if(rotated)fs.renameSync(previous,saved)
    if(e.code==='newer_db')reason='备份版本过高，请先更新软件。'
    return {db:open(home),restoreError:reason}
  }finally{
    fs.rmSync(used,{force:true})
    if(stage)try{fs.rmSync(stage,{recursive:true,force:true})}catch(e){console.error('restore',e.code)}
  }
  if(rotated)try{fs.rmSync(previous,{recursive:true})}catch(e){console.error('restore',e.code)}
  return {db,restored}
}
