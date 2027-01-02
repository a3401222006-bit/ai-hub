import {split} from './notes.mjs'
const ms=t=>t==null?null:typeof t==='number'?t:Date.parse(t)||null;
const txt=c=>typeof c==='string'?c:Array.isArray(c)?c.map(x=>x.type==='image'?'[图片]':x.text??'').join(''):'';
// 「/」命令在文件里包着一层标签：命令还原成用户打的那句，它的结果算 Claude 的回答
const command=x=>{const name=/^\s*(?:<command-message>[^<]*<\/command-message>\s*)?<command-name>\/?([^<]+)<\/command-name>/.exec(x)?.[1];
  return name&&('/'+name.trim()+' '+(/<command-args>([\s\S]*?)<\/command-args>/.exec(x)?.[1]??'').trim()).trim()};
const output=x=>{const m=/^\s*<local-command-std(?:out|err)>([\s\S]*?)<\/local-command-std(?:out|err)>\s*$/.exec(x??'');
  return m&&m[1].replace(/\x1b\[[\d;]*m/g,'').trim()};

export default function claude(o,off,{S,add,res,turn,ign,unk,ctx,end,turnGet,n,quota,nid,uid}){const t=ms(o.timestamp);
    const speak=(k,text)=>{const {said,notes}=split(text);if(notes.length)add(said?k+':s':k,'notice','system',notes.join('\n'),off,t);if(said||!notes.length)add(k,'message','user',said,off,t)}
    if(o.cwd&&typeof o.cwd==='string') S.cwd=o.cwd
    if(o.type==='custom-title') S.custom=o.customTitle
    if(o.type==='ai-title') S.ai=o.aiTitle
    if(o.type==='user'){if(o.promptId)turn(o.promptId,t);const c=typeof o.message.content==='string'?[{type:'text',text:o.message.content}]:o.message.content;
      const w=o.origin?.kind,peer=w==='peer',note=!o.isMeta&&!peer&&(w?w!=='human':c[0]?.text?.startsWith('<task-notification>'));
      c.forEach((b,i)=>{const k=o.uuid+':'+i;
        if(b.type==='tool_result')res(b.tool_use_id,b.content,b.is_error?'error':'done',off);
        else if(b.type==='text'&&o.isMeta&&b.text?.startsWith('<local-command-caveat>'))ign('命令说明')
        else if(b.type==='text'&&!o.isMeta&&!note&&output(b.text)!=null){const say=output(b.text);say?add(k,'message','claude',say==='Compacted'?'前面的对话已经压成摘要。':say,off,t):ign('空结果')}
        else if(b.type==='text'&&!o.isMeta&&!note&&command(b.text))add(k,'message','user',command(b.text),off,t)
        else if(b.type==='text'&&!o.isMeta&&!note&&!peer&&!o.isCompactSummary)speak(k,b.text)
        else if(b.type==='text')add(k,o.isMeta||note?'notice':'message',o.isMeta||note?'system':peer?'peer':'user',b.text,off,t);
        else if(b.type==='image'||b.type==='document')add(k,o.isMeta||note?'notice':'message',o.isMeta||note?'system':peer?'peer':'user',b.type==='image'?'[图片]':'[document]',off,t);else unk('user/'+b.type,off)})}
    else if(o.type==='assistant'){const u=o.message.usage;if(u&&S.turn&&o.message.model!=='<synthetic>')ctx.run((u.input_tokens||0)+(u.cache_read_input_tokens||0)+(u.cache_creation_input_tokens||0),null,S.turn);
      o.message.content.forEach((b,i)=>{const k=o.uuid+':'+i;
        if(b.type==='text'&&o.message.model==='<synthetic>'&&b.text==='No response requested.')ign('synthetic')
        else if(b.type==='text')add(k,'message','claude',b.text,off,t);
        else if(/thinking/.test(b.type))b.thinking?add(k,'thinking','claude',b.thinking,off,t):ign('空思考');
        else if(/tool_use$/.test(b.type)){add(b.id,'tool','claude',null,off,t,{name:b.name,input:b.input});
          if(b.name==='ExitPlanMode'&&b.input?.plan)add(b.id+':plan','message','claude',b.input.plan,off,t,{name:'plan'})} // 计划是写给人看的，单独成一条
        else unk('assistant/'+b.type,off)})}
    else if(o.type==='system'&&o.subtype==='local_command'){const say=output(o.content),name=command(o.content??'');say?add(o.uuid+':0','message','claude',say,off,t):name?add(o.uuid+':0','message','user',name,off,t):ign('命令')}
    else if(o.type==='attachment'&&o.attachment?.type==='queued_command'){ // AI 干活时插进来的话
      const a=o.attachment,w=a.origin?.kind??(a.commandMode&&a.commandMode!=='prompt'?a.commandMode:txt(a.prompt).startsWith('<task-notification>')?'task-notification':undefined), // 新版不写 origin，只写 commandMode
        me=w==='human'||(!w&&!a.isMeta);
      if(me)speak(o.uuid+':q',txt(a.prompt))
      else add(o.uuid+':q',w==='peer'?'message':'notice',w==='peer'?'peer':'system',txt(a.prompt),off,t)}
    else ign(o.type)}
