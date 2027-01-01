import {Chat} from '../server/chat.mjs'
import {writeFile} from './helper.mjs'
import {fs,path,open,makeEnv} from './chat-helper.mjs'

export const middle={oldStart:2,oldCount:1,newStart:2,newCount:1}
export async function project(t,old='a\nb\nc\nd\ne\n',next='a\nB\nc\nd\nE\n'){
  const env=makeEnv(),db=open(env.home),chat=new Chat(db,{...env,cli:{}})
  t.after(async()=>{await chat.close();db.close();env.cleanup()})
  const cwd=path.join(env.root,'work'),put=(f,data)=>writeFile(path.join(cwd,f),data)
  const read=f=>fs.readFileSync(path.join(cwd,f),'utf8')
  put('d/x',old)
  put('gone','old')
  put('other','1')
  chat.register('a',{provider:'claude'},cwd,1)('native')
  const a=await chat.snaps.take(cwd)
  put('d/x',next)
  put('added','new')
  put('other','2')
  fs.unlinkSync(path.join(cwd,'gone'))
  const b=await chat.snaps.take(cwd)
  db.prepare("INSERT INTO runs(id,thread_id,cwd,status,started_at,ended_at,provider,before_ref,after_ref) VALUES('r','a',?,'done',1,2,'claude',?,?)").run(cwd,a,b)
  const revert=(file,opts={})=>chat.revert('r',{path:file,...opts})
  return {db,chat,cwd,put,read,revert,env}
}
