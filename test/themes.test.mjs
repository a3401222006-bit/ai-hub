import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {styles} from '../web/settings.js'
const css=fs.readFileSync(new URL('../web/themes.css',import.meta.url),'utf8'),server=fs.readFileSync(new URL('../server/settings.mjs',import.meta.url),'utf8')
const lum=h=>{h=h.slice(1);if(h.length===3)h=[...h].map(c=>c+c).join('');const [r,g,b]=[0,2,4].map(i=>parseInt(h.slice(i,i+2),16)/255).map(x=>x<=.03928?x/12.92:((x+.055)/1.055)**2.4);return .2126*r+.7152*g+.0722*b}
const ratio=(a,b)=>{const [x,y]=[lum(a),lum(b)].sort((p,q)=>q-p);return(x+.05)/(y+.05)}
test('每个配色都有颜色，字在底色、侧栏、卡片上都看得清，后台也认',()=>{
  for(const name of Object.keys(styles)){
    assert.ok(server.match(/style:\[(.*?)\]/)[1].includes("'"+name+"'"),name)
    if(name==='auto')continue
    const v=Object.fromEntries([...css.match(new RegExp('^\\[data-style='+name+'\\]\\{(.*)\\}','m'))[1].matchAll(/--([\w-]+):(#\w+)/g)].map(m=>[m[1],m[2]]))
    for(const on of ['bg','side','card'])for(const ink of ['tx','mu','claude','codex','antigravity'])assert.ok(ratio(v[ink],v[on])>=4.5,`${name}：${ink} 在 ${on} 上只有 ${ratio(v[ink],v[on]).toFixed(2)}`)
  }
})
