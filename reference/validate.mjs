// 用真实会话验证 schema.sql 装得下。原文件只读；只输出数量，不打印聊天内容。
// 用法：node validate.mjs <claude|codex|codex-gpt|antigravity> <数据库输出目录> [最多读多少 MB]
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createHash,randomUUID as uid} from 'node:crypto';import {DatabaseSync} from 'node:sqlite';
const [src,out,cap='200']=process.argv.slice(2),H=os.homedir(),M=os.hostname(),LIM=4000,t0=Date.now();
const ROOT={claude:['.claude/projects'],codex:['.codex/sessions'],'codex-gpt':['.claude/codex-gpt/sessions'],antigravity:['.gemini/antigravity/brain','.gemini/antigravity-cli/brain']}[src].map(d=>path.join(H,d));
const prov=src==='codex-gpt'?'codex':src,wanted=f=>src==='antigravity'?f.endsWith('transcript_full.jsonl'):f.endsWith('.jsonl');
let files=ROOT.flatMap(r=>fs.existsSync(r)?fs.readdirSync(r,{recursive:true}).filter(wanted).map(f=>path.join(r,f)):[])
  .map(p=>({p,s:fs.statSync(p)})).sort((a,b)=>b.s.mtimeMs-a.s.mtimeMs);
const total=files.length;let mb=0;
files=files.filter(f=>f.s.size<4e7&&mb+f.s.size/1e6<=+cap&&(mb+=f.s.size/1e6,true)).map(f=>({...f,buf:fs.readFileSync(f.p)}));

const str=x=>x==null?null:typeof x==='string'?x:JSON.stringify(x);
const cut=x=>{x=str(x);return x&&x.length>LIM?[x.slice(0,LIM),1]:[x,0]};
const ms=t=>t==null?null:typeof t==='number'?t:Date.parse(t)||null;
const txt=c=>typeof c==='string'?c:Array.isArray(c)?c.map(x=>x.text??'').join(''):'';
const inc=(o,k)=>{o[k]=(o[k]||0)+1};
const TOOLS=new Set(['CommandExecution','FileChange','McpToolCall','Extension','ImageView','SubAgentActivity','CollabAgentToolCall','FunctionCallOutput','WebSearch']);

function openDb(f,fresh){
  if(fresh)for(const x of['','-wal','-shm'])fs.rmSync(f+x,{force:true});
  const db=new DatabaseSync(f);db.exec('PRAGMA journal_mode=WAL;PRAGMA foreign_keys=ON;PRAGMA synchronous=OFF');
  if(fresh)db.exec(fs.readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));
  return db}

// 每次都从数据库恢复状态，不依赖内存，等于每次都重启过
function reader(db,f,st){
  let nid=path.basename(f.p,'.jsonl'),origin=src==='codex-gpt'?'ask_gpt':'app',parent=null;
  if(f.p.includes(path.sep+'subagents'+path.sep)){origin='subagent';parent=path.basename(f.p.split(path.sep+'subagents')[0]);nid=parent+'/'+nid}
  if(src==='antigravity')nid=path.basename(f.p.split(path.sep+'.system_generated')[0]);
  const P=s=>db.prepare(s),find=P('SELECT * FROM natives WHERE provider=? AND native_id=? AND machine=?');
  let n=find.get(prov,nid,M);
  if(!n){const th=uid();P('INSERT INTO threads(id,machine) VALUES(?,?)').run(th,M);
    P('INSERT INTO natives(id,thread_id,provider,origin,native_id,machine,parent_native_id,path,adapter_version) VALUES(?,?,?,?,?,?,?,?,1)').run(uid(),th,prov,origin,nid,M,parent,f.p);n=find.get(prov,nid,M)}
  let S=JSON.parse(n.cursor_state),ord=P('SELECT coalesce(max(ord),0) m FROM items WHERE thread_id=?').get(n.thread_id).m;
  const has=P('SELECT 1 FROM items WHERE native_ref=? AND native_key=?'),
    ins=P('INSERT INTO items(id,thread_id,native_ref,native_key,turn_id,kind,author,text,tool_name,tool_status,tool_input,truncated,raw_offset,created_at,ord) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'),
    upd=P('UPDATE items SET tool_output=?,tool_status=?,output_offset=?,truncated=max(truncated,?) WHERE native_ref=? AND native_key=?'),
    turnIn=P("INSERT INTO turns(id,native_ref,native_key,status,started_at) VALUES(?,?,?,'unknown',?) ON CONFLICT DO NOTHING"),turnGet=P('SELECT id FROM turns WHERE native_ref=? AND native_key=?'),
    ctx=P('UPDATE turns SET context_used=?,context_limit=coalesce(?,context_limit) WHERE id=?'),end=P('UPDATE turns SET status=?,ended_at=? WHERE id=?'),
    quota=P('INSERT INTO quotas VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING');
  const turn=(k,t)=>{turnIn.run(uid(),n.id,k,t);S.turn=turnGet.get(n.id,k).id};
  const add=(key,kind,author,text,off,at,tool={})=>{if(has.get(n.id,key))return;const[ti,a]=cut(tool.input);
    ins.run(uid(),n.thread_id,n.id,key,S.turn??null,kind,author,text??null,tool.name??null,tool.name?'running':null,ti,a,off,at,++ord);st.rows++};
  const res=(key,o,s,off)=>{const[v,a]=cut(o);if(!upd.run(v,s,off,a,n.id,key).changes)inc(st,'resultWithoutCall')};
  const ign=k=>inc(st.ignored,k),unk=(k,off)=>{inc(st.unknown,k);add('@'+off,'unknown','system',k,off,null)};
  const A={
  claude(o,off){const t=ms(o.timestamp);
    if(o.type==='user'){if(o.promptId)turn(o.promptId,t);const c=typeof o.message.content==='string'?[{type:'text',text:o.message.content}]:o.message.content;
      c.forEach((b,i)=>{const k=o.uuid+':'+i;
        if(b.type==='tool_result')res(b.tool_use_id,b.content,b.is_error?'error':'done',off);
        else if(b.type==='text')add(k,o.isMeta?'notice':'message',o.isMeta?'system':'user',b.text,off,t);
        else if(b.type==='image'||b.type==='document')add(k,'message','user','['+b.type+']',off,t);else unk('user/'+b.type,off)})}
    else if(o.type==='assistant'){const u=o.message.usage;if(u&&S.turn)ctx.run((u.input_tokens||0)+(u.cache_read_input_tokens||0)+(u.cache_creation_input_tokens||0),null,S.turn);
      o.message.content.forEach((b,i)=>{const k=o.uuid+':'+i;
        if(b.type==='text')add(k,'message','claude',b.text,off,t);
        else if(/thinking/.test(b.type))b.thinking?add(k,'thinking','claude',b.thinking,off,t):ign('空思考');
        else if(/tool_use$/.test(b.type))add(b.id,'tool','claude',null,off,t,{name:b.name,input:b.input});else unk('assistant/'+b.type,off)})}
    else if(o.type==='attachment'&&o.attachment?.type==='queued_command'){ // AI 干活时插进来的话
      const a=o.attachment,w=a.origin?.kind,me=w==='human'||(!w&&!a.isMeta);
      add(o.uuid+':q',me||w==='peer'?'message':'notice',me?'user':w==='peer'?'peer':'system',txt(a.prompt),off,t)}
    else ign(o.type)},
  codex(o,off){const p=o.payload||{},t=ms(o.timestamp);if(o.type!=='event_msg')return ign(o.type+'/'+(p.type??''));
    if(p.type==='task_started')turn(p.turn_id,t);
    else if(p.type==='task_complete'||p.type==='turn_aborted'){const x=turnGet.get(n.id,p.turn_id);if(x)end.run(p.type==='turn_aborted'?'interrupted':'done',t,x.id)}
    else if(p.type==='token_count'){const i=p.info;if(i&&S.turn)ctx.run(i.last_token_usage?.total_tokens??null,i.model_context_window??null,S.turn);
      for(const w of['primary','secondary']){const r=p.rate_limits?.[w];if(!r)continue;const pool=(p.rate_limits.limit_id||'codex')+'/'+r.window_minutes+'m',v=r.used_percent+'@'+r.resets_at;
        if(S['q'+pool]!==v){S['q'+pool]=v;quota.run(uid(),'codex',pool,r.used_percent,r.resets_at?r.resets_at*1000:null,t??0,nid+':'+off+':'+w)}}}
    else if(p.type==='item_completed'){const x=p.item,k=x.id??'@'+off,T=x.type;
      if(T==='UserMessage'||T==='AgentMessage')add(k,'message',T==='UserMessage'?'user':'codex',txt(x.content)||x.text||'',off,t);
      else if(T==='Reasoning'){const s=str(x.summary_text??x.summary);s&&s!=='[]'?add(k,'thinking','codex',s,off,t):ign('空思考')}
      else if(TOOLS.has(T)){add(k,'tool','codex',null,off,t,{name:T,input:x.command??x.changes??x.arguments??x.tool??x.path});res(k,x.aggregated_output??x.stdout??x.result??x.output,x.status??'done',off)}
      else if(T==='ContextCompaction')add(k,'notice','system','上下文已压缩',off,t);else unk('item/'+T,off)}
    else ign('ev/'+p.type)},
  antigravity(o,off){const t=ms(o.created_at),k='s'+o.step_index;
    if(o.type==='USER_INPUT'){turn(k,t);add(k,'message','user',o.content??'',off,t)}
    else if(o.type==='PLANNER_RESPONSE'){if(o.thinking)add(k+':t','thinking','antigravity',o.thinking,off,t);if(o.content)add(k,'message','antigravity',o.content,off,t);
      S.calls=(o.tool_calls||[]).map((c,i)=>{add(k+':c'+i,'tool','antigravity',null,off,t,{name:c.name??'tool',input:c.args??c.arguments});return k+':c'+i})}
    else if(o.source==='MODEL'){const c=S.calls?.shift();c?res(c,o.content??o.error,str(o.status)?.toLowerCase(),off):unk('没有对应调用的结果',off)} // 结果按调用顺序配对
    else if(o.source==='SYSTEM')add(k,'notice','system',o.content??o.type,off,t);else unk(o.source+'/'+o.type,off)}}[prov];
  return{offset:n.read_offset,reset(){S={}},feed(buf,from,to){let i=from;
    while(i<to){const e=buf.indexOf(10,i);if(e<0||e>=to)break;if(e>i){let o;try{o=JSON.parse(buf.toString('utf8',i,e))}catch{inc(st,'badLines')}if(o)A(o,i)}i=e+1}
    P('UPDATE natives SET read_offset=?,cursor_state=? WHERE id=?').run(i,JSON.stringify(S),n.id)}}}

const stats=()=>({rows:0,badLines:0,resultWithoutCall:0,unknown:{},ignored:{}});
const tx=(db,fn)=>{db.exec('BEGIN');fn();db.exec('COMMIT')};
const digest=db=>{const h=createHash('sha256');for(const r of db.prepare('SELECT v.native_id,i.native_key,i.kind,i.author,i.text,i.tool_name,i.tool_status,i.tool_input,i.tool_output,i.raw_offset,i.output_offset,i.ord,t.native_key tk FROM items i JOIN natives v ON v.id=i.native_ref LEFT JOIN turns t ON t.id=i.turn_id ORDER BY 1,12').iterate())h.update(JSON.stringify(r));
  for(const r of db.prepare('SELECT source_key,used_pct,resets_at FROM quotas ORDER BY 1').iterate())h.update(JSON.stringify(r));return h.digest('hex')};
// A：一次读完
const fa=path.join(out,`v-${src}.db`),fb=path.join(out,`v-${src}-split.db`),st=stats(),sb=stats();let a=openDb(fa,true);
tx(a,()=>{for(const f of files)reader(a,f,st).feed(f.buf,0,f.buf.length)});const da=digest(a),rows=st.rows;
// B：每个文件断在中间，关掉数据库重开，再从记录的位置接着读
let b=openDb(fb,true);tx(b,()=>{for(const f of files)reader(b,f,sb).feed(f.buf,0,Math.floor(f.buf.length*.6))});b.close();b=openDb(fb);
tx(b,()=>{for(const f of files){const r=reader(b,f,sb);r.feed(f.buf,r.offset,f.buf.length)}});const db2=digest(b);b.close();
// C：在 A 上从头重读，内容必须完全不变
tx(a,()=>{for(const f of files){const r=reader(a,f,stats());r.reset();r.feed(f.buf,0,f.buf.length)}});const dc=digest(a);
// D：用解析器没用到的另一份记录核对有没有漏发言
const norm=s=>(s||'').replace(/\s+/g,' ').trim(),chk={checked:0,missing:0};
for(const f of files){const have=a.prepare("SELECT i.text,i.author FROM items i JOIN natives v ON v.id=i.native_ref WHERE v.path=? AND i.text IS NOT NULL").all(f.p),mine=have.filter(x=>x.author===prov).map(x=>norm(x.text)),users=have.filter(x=>x.author!==prov).map(x=>norm(x.text));
  let line=-1,skip=0;for(const l of f.buf.toString('utf8').split('\n')){line++;let o;if(!l)continue;try{o=JSON.parse(l)}catch{continue}
    if(line===0)skip=o.payload?.subagent_history_start_ordinal??0;if(line<skip)continue; // 子 agent 开头抄的父会话历史
    if(prov==='codex'&&o.type==='response_item'&&o.payload?.type==='message'&&o.payload.role==='assistant'){const t=norm(txt(o.payload.content).replace(/<oai-mem-citation>[\s\S]*$/,''));if(t){chk.checked++;if(!mine.includes(t))chk.missing++}}
    if(prov==='claude'&&o.type==='last-prompt'&&o.lastPrompt){const t=norm(o.lastPrompt).replace(/…$/,'').slice(0,60);if(t){chk.checked++;if(!users.some(u=>u.includes(t)))chk.missing++}}}}
a.exec('PRAGMA wal_checkpoint(TRUNCATE)');const one=(s,...p)=>Object.values(a.prepare(s).get(...p))[0];
a.exec("INSERT INTO items_fts(items_fts,rank) VALUES('integrity-check',1)");
let guard=0;const two=a.prepare('SELECT id,thread_id FROM natives LIMIT 2').all(); // 约束要真的拦得住串会话
if(two.length===2)try{a.prepare("INSERT INTO items(id,thread_id,native_ref,kind,author,ord) VALUES('x',?,?,'message','user',99999999)").run(two[0].thread_id,two[1].id)}catch{guard=1}
const R={src,files:files.length+'/'+total,rawMB:+mb.toFixed(1),dbMB:+(fs.statSync(fa).size/1e6).toFixed(1),items:rows,messages:one("SELECT count(*) FROM items WHERE kind='message'"),
  splitSame:da===db2,rereadSame:da===dc,crossCheck:src==='antigravity'?'无独立来源':chk,badLines:st.badLines,unknown:st.unknown,resultWithoutCall:st.resultWithoutCall,
  toolsNoResult:one("SELECT count(*) FROM items WHERE tool_status='running'"),fkErrors:a.prepare('PRAGMA foreign_key_check').all().length,crossThreadBlocked:!!guard,
  itemsNoTurn:one('SELECT count(*) FROM items WHERE turn_id IS NULL'),turns:one('SELECT count(*) FROM turns'),turnsWithContext:one('SELECT count(*) FROM turns WHERE context_used IS NOT NULL'),quotas:one('SELECT count(*) FROM quotas'),sec:(Date.now()-t0)/1000};
a.close();console.log(JSON.stringify(R));
process.exitCode=R.splitSame&&R.rereadSame&&guard&&!R.fkErrors&&!R.badLines&&!R.resultWithoutCall&&!chk.missing&&rows?0:1;
