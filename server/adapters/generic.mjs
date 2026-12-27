export default function generic(o,off,{S,add,res,turn,end,n,unk}){
  const t=o.at
  switch(o.type){
    case 'meta':S.cwd=o.cwd;break
    case 'user':turn(o.id,t);add(o.id,'message','user',o.text,off,t);break
    case 'text':case 'thinking':add(o.id,o.type==='text'?'message':'thinking',n.provider,o.text,off,t);break
    case 'tool':add(o.id,'tool',n.provider,null,off,t,{name:o.name,input:o.input});break
    case 'result':res(o.tool,o.output,o.status,off);break
    case 'end':if(S.turn)end.run(o.status,t,S.turn);break
    case 'session':case 'usage':break
    default:unk(o.type,off)
  }
}
