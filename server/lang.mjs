// 后台只有手机推送和配对页要自己翻；接口返回的文字一律是中文，由各个窗口按自己的语言翻
import fs from 'node:fs'
import {make,pick} from '../web/i18n.js'
const loaded=new Map()
export function words(setting='zh-CN',prefs=[Intl.DateTimeFormat().resolvedOptions().locale]){
  const code=pick(setting,prefs)
  if(!loaded.has(code)){
    let dict={}
    if(code!=='zh-CN')try{dict=JSON.parse(fs.readFileSync(new URL('../web/lang/'+code+'.json',import.meta.url),'utf8'))}catch{}
    loaded.set(code,make(code,dict))
  }
  return loaded.get(code)
}
