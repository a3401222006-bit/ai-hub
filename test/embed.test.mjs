import test from 'node:test'
import assert from 'node:assert/strict'
import {canEmbed} from '../server/embed.mjs'

const dns=async()=>[{address:'93.184.216.34'}]
const site=(headers,status=200)=>async()=>({status,headers:new Headers(headers)})

test('网站不许嵌入时认得出来',async()=>{
  assert.equal(await canEmbed('https://a.example.com/1',{dns,get:site({'x-frame-options':'SAMEORIGIN'})}),false)
  assert.equal(await canEmbed('https://a.example.com/2',{dns,get:site({'x-frame-options':'DENY'})}),false)
  assert.equal(await canEmbed('https://a.example.com/3',{dns,get:site({'content-security-policy':"default-src 'self'; frame-ancestors 'none'"})}),false)
  assert.equal(await canEmbed('https://a.example.com/4',{dns,get:site({'content-security-policy':'frame-ancestors *'})}),true)
  assert.equal(await canEmbed('https://a.example.com/5',{dns,get:site({'content-security-policy-report-only':"frame-ancestors 'none'"})}),true)
  assert.equal(await canEmbed('https://a.example.com/6',{dns,get:site({})}),true)
})

test('跳转后按最后那页算；本机和内网地址一律不去访问',async()=>{
  const hits=[],get=async u=>{hits.push(String(u));return u.pathname==='/go'?{status:302,headers:new Headers({location:'/end'})}:{status:200,headers:new Headers({'x-frame-options':'DENY'})}}
  assert.equal(await canEmbed('https://b.example.com/go',{dns,get}),false)
  assert.deepEqual(hits,['https://b.example.com/go','https://b.example.com/end'])
  hits.length=0
  for(const u of ['http://b.example.com/','https://127.0.0.1/','https://[::1]/','https://192.168.5.1/','https://router/','https://nas.local/','https://b.example.com:8443/','https://u:p@b.example.com/','坏的'])assert.equal(await canEmbed(u,{dns,get}),true,u)
  assert.equal(await canEmbed('https://in.example.com/',{dns:async()=>[{address:'192.168.5.1'}],get}),true)
  const jump=async u=>{hits.push(String(u));return {status:302,headers:new Headers({location:'https://127.0.0.1/'})}}
  assert.equal(await canEmbed('https://c.example.com/',{dns,get:jump}),true)
  assert.deepEqual(hits,['https://c.example.com/'])
})

test('网站太慢或出错就照旧打开',async()=>{
  const t=Date.now()
  assert.equal(await canEmbed('https://slow.example.com/',{dns,ms:50,get:()=>new Promise(()=>{})}),true)
  assert.ok(Date.now()-t<1000)
  assert.equal(await canEmbed('https://bad.example.com/',{dns,get:async()=>{throw new Error('x')}}),true)
})
