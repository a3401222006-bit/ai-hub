import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'

const [home,...args]=process.argv.slice(2)
const file=name=>path.join(home,name)
const scenario=JSON.parse(fs.readFileSync(file('scenario.json')))
const chunks=[]
for await(const b of process.stdin)chunks.push(b)
const input=Buffer.concat(chunks),script=input.toString()
const step=args.includes('-N')?'tunnel':args.at(-1).startsWith('sh -c ')?'upload':
  script.includes('uname -s')?'probe':script.includes('nodejs.org')?'node':script.trimEnd().endsWith(' stop')?'stop':'start'
fs.appendFileSync(file('calls'),JSON.stringify({args,step,pid:process.pid})+'\n')
if(scenario.error&&step===(scenario.fail??'probe')){
  console.error(scenario.error)
  process.exitCode=255
}else if(scenario.hang===step){
  setInterval(()=>{},1000)
}else if(step==='probe'){
  const tag=script.match(/HUB_[a-f0-9]{12}_/)[0]
  console.log('welcome\nos=wrong')
  const info={home:'/Users/me',os:'Darwin',arch:'arm64',node:'/bin/node',app:'yes',tar:'yes',curl:'yes',shasum:'yes',...scenario.info}
  for(const [k,v] of Object.entries(info))console.log(tag+k+'='+v)
}else if(step==='upload'){
  fs.writeFileSync(file('app.tgz'),input)
  fs.writeFileSync(file('scenario.json'),JSON.stringify({...scenario,info:{...scenario.info,node:'/bin/node',app:'yes'}}))
}else if(step==='tunnel'){
  const port=Number(args[args.indexOf('-L')+1].split(':')[1])
  const server=http.createServer((req,res)=>{
    if(req.url!=='/api/hello?n=x'||fs.existsSync(file('dead')))res.writeHead(404)
    res.end(JSON.stringify({proof:'ok'}))
  })
  server.listen(port,'127.0.0.1')
}else if(step!=='node'){
  console.log('welcome')
  console.log(JSON.stringify({ok:true,version:'test',outdated:true}))
}
