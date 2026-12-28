// Claude 桌面版的 UserPromptSubmit 钩子：它的进程一直开着，不知道总管里新聊的几轮，发话前补给它。
// 出任何错都不出声、不挡路。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {repair} from './card.mjs'
import {missing} from './both.mjs'

try{
  let raw=''
  for await(const c of process.stdin)raw+=c
  const {session_id:id,transcript_path:file}=JSON.parse(raw)
  const home=os.homedir(),hub=path.join(process.env.AI_HUB_HOME||path.join(home,'.ai-hub'),'hub.db')
  // 总管自己开的进程会自己补，这里只管桌面版的
  if(process.env.CLAUDE_CODE_ENTRYPOINT==='claude-desktop'&&fs.existsSync(hub)){
    const me=JSON.parse(fs.readFileSync(path.join(process.env.CLAUDE_CONFIG_DIR||path.join(home,'.claude'),'sessions',Number(process.env.CLAUDE_PID)+'.json'),'utf8'))
    const db=new DatabaseSync(hub,{readOnly:true,timeout:500})
    const runs=me.sessionId===id?db.prepare(`SELECT text,answer,started_at,ended_at FROM runs WHERE provider='claude' AND sent=1 AND review_id IS NULL AND ended_at IS NOT NULL
      AND coalesce(json_extract(relay,'$.hidden'),0)=0 AND started_at>? AND thread_id IN (SELECT thread_id FROM natives WHERE provider='claude' AND native_id=?)
      ORDER BY started_at DESC,rowid DESC LIMIT 20`).all(Date.now()-7*86400000,id):[]
    const card=repair(await missing(file,runs,me.startedAt)).trim()
    if(card)process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:'UserPromptSubmit',additionalContext:card}}))
    db.close()
  }
}catch{}
