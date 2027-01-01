// 按量计费的查账户还剩多少钱。密钥只发给这里写死的官方地址，说明文件改不了。
import http from 'node:http'

const urls={dsh:'https://api.deepseek.com/user/balance',deepseek:'https://api.deepseek.com/user/balance'}
const signs={CNY:'¥',USD:'$'}
export const supported=id=>Object.hasOwn(urls,id)
const fail=(message,auth=false)=>Object.assign(new Error(message),{auth,known:true})
function request(url,init){
  const restore=http.setGlobalProxyFromEnv?.(process.env)
  try{return fetch(url,init)}finally{restore?.()}
}
// 返回 [{unit:'¥',left:12.3}]；一个账户可能同时有人民币和美元
export async function read(id,key,send=request){
  let r,data
  try{r=await send(urls[id],{headers:{Authorization:'Bearer '+key,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(15000)})}
  catch{throw fail('连接 DeepSeek 失败，请稍后重试。')}
  if(!r.ok){
    await r.body?.cancel().catch(()=>{})
    throw r.status===401||r.status===403?fail('密钥无效或已过期。',true):fail('DeepSeek 查询失败（HTTP '+r.status+'），请稍后重试。')
  }
  try{data=await r.json()}catch{}
  const rows=Array.isArray(data?.balance_infos)?data.balance_infos.map(b=>({unit:signs[b?.currency],left:typeof b?.total_balance==='string'&&b.total_balance.trim()?Number(b.total_balance):NaN})):[]
  if(!rows.length||rows.some(b=>!b.unit||!Number.isFinite(b.left)))throw fail('无法识别 DeepSeek 返回的内容，返回格式可能已变更。')
  const some=rows.filter(b=>b.left!==0)
  return some.length?some:rows.slice(0,1)
}
