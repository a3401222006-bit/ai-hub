// 把 launcher/faces 的画稿写进网页的 faces.js：node launcher/faces2web.mjs <web/faces.js>
import fs from 'node:fs'
const out=process.argv[2],q=s=>"'"+s+"'"
const art=['claude','codex','antigravity'].map(id=>{
  const faces=fs.readFileSync(new URL('faces/'+id+'.txt',import.meta.url),'utf8').split('@').slice(1).map(b=>{
    const [name,...rows]=b.trim().split(/\r?\n/)
    return '    '+name+': '+q(rows.join(';'))
  })
  return '  '+id+': {\n'+faces.join(',\n')+'\n  }'
}).join(',\n')
const old=fs.readFileSync(out,'utf8')
fs.writeFileSync(out,old.replace(/const ART = \{[\s\S]*?\n\};/,()=>'const ART = {\n'+art+'\n};'))
