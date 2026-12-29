// 看着一个后台线程：它意外退出就重开，等 1、2、4 秒各试一次；十分钟内还不行就停手，让界面说清楚。
import {halt} from './halt.mjs'
export function keep(spawn,{onMessage,onLost,wait=1000,windowMs=600000,now=Date.now}){
  let worker,timer,closed=false,deaths=[]
  function open(){
    const w=worker=spawn()
    w.on('message',onMessage)
    w.on('error',e=>console.error('后台线程出错',e?.code??e?.name))
    w.once('exit',()=>{
      if(closed)return
      deaths=[...deaths.filter(t=>now()-t<windowMs),now()]
      onLost(deaths.length<=3)
      if(deaths.length<=3)timer=setTimeout(open,wait*2**(deaths.length-1))
    })
  }
  open()
  return async()=>{closed=true;clearTimeout(timer);await halt(worker)}
}
