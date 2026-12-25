const str=x=>x==null?null:typeof x==='string'?x:JSON.stringify(x);
const ms=t=>t==null?null:typeof t==='number'?t:Date.parse(t)||null;
const txt=c=>typeof c==='string'?c:Array.isArray(c)?c.map(x=>x.text??'').join(''):'';

export default function antigravity(o,off,{S,add,res,turn,ign,unk,ctx,end,turnGet,n,quota,nid,uid}){const t=ms(o.created_at),k='s'+o.step_index;
    if(o.type==='USER_INPUT'){turn(k,t);add(k,'message','user',(o.content??'').replace(/【图片】\r?\n[\s\S]*?\r?\n【图片到此】/g,'[图片]'),off,t)}
    else if(o.type==='PLANNER_RESPONSE'){if(o.thinking)add(k+':t','thinking','antigravity',o.thinking,off,t);if(o.content)add(k,'message','antigravity',o.content,off,t);
      S.calls=(o.tool_calls||[]).map((c,i)=>{add(k+':c'+i,'tool','antigravity',null,off,t,{name:c.name??'tool',input:c.args??c.arguments});return k+':c'+i})}
    else if(o.source==='MODEL'){const c=S.calls?.shift();c?res(c,o.content??o.error,str(o.status)?.toLowerCase(),off):unk('没有对应调用的结果',off)} // 结果按调用顺序配对
    else if(o.source==='SYSTEM')add(k,'notice','system',o.content??o.type,off,t);else unk(o.source+'/'+o.type,off)}