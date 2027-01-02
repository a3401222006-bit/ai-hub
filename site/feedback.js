// 试用意见页：朋友写，作者带着钥匙（网址 # 后面的 k）来审核。规则都在数据库那边把关，这里只管显示
// 英文主页点进来带 ?lang=en，没有的词照中文显示
const en=new URLSearchParams(location.search).get('lang')==='en'
const EN={
 "没连上，检查一下网络再试": "Could not connect. Check your network and try again",
 "出错了，过一会儿再试": "Something went wrong. Try again in a while",
 "等作者看": "Waiting for the author",
 "会改": "Will fix",
 "已改好": "Fixed",
 "先放着": "On hold",
 "这次不做": "Not this time",
 "这张图片读不出来，换一张": "Could not read this image. Try another one",
 "这张图片太大了": "This image is too large",
 "放大": "Enlarge",
 "截图": "Screenshot",
 "没读到，点一下再试": "Not loaded. Click to retry",
 "没删掉，再试一次": "Not deleted. Try again",
 "有新内容，点这里显示": "New feedback. Click to show",
 "点一下去掉": "Click to remove",
 "要发的截图，点一下去掉": "Screenshot to send, click to remove",
 "最多三张图": "Three images at most",
 "正在发…": "Sending…",
 "收到了，谢谢！就在下面。": "Got it, thank you! It is listed below.",
 "。写的内容还在。": ". What you wrote is still here.",
 "确定删掉？": "Really delete?",
 "第一次卡在": "First got stuck at",
 "以为会怎样，结果怎样": "Expected and actual",
 "平时用": "Usually uses",
 "补充一句": "Add a comment",
 "发出去": "Send",
 "收起": "Close",
 "先在最上面填个称呼": "Fill in a name at the top first",
 "想补一句就写，朋友看得到": "Add a note if you like, everyone can see it",
 "给这条写一句": "Note on this one",
 "没存上，用审核链接重新打开一次": "Not saved. Open the review link again",
 "存好了": "Saved",
 "通过": "Accept",
 "不做": "Decline",
 "删掉": "Delete",
 "全部": "All",
 "要你看": "For you",
 "删掉我写的": "Delete mine",
 "删掉这句": "Delete this comment",
 "作者": "Author",
 "改动说明": "What changed",
 "这里没有了。": "Nothing here.",
 "还没人写，你来第一个。": "Nothing yet. Be the first.",
 "刚才没刷新成功，下面是上一次读到的。": "Could not refresh. This is the last version loaded.",
 "审核链接不对": "This review link is not valid",
 "正在打开审核模式…": "Opening review mode…",
 "再试一次": "Try again",
 "看普通页": "Open the normal page",
 "审核朋友的意见": "Review feedback",
 "只有你能看到这一页。点「通过」的，AI 才会去改。这台设备已经记住，以后直接打开普通网址也是审核页。": "Only you see this page. The AI works only on what you accept. This device is remembered, so the normal address opens review mode too.",
 "退出审核": "Leave review mode",
 "还没人写。有人写了会出现在这里，每条下面有「通过」按钮。": "Nothing yet. New feedback shows up here with an Accept button.",
 "页面版本旧了，刷新一下再发": "This page is out of date. Refresh and send again",
 "先填个称呼": "Fill in a name first",
 "还没写内容": "Nothing written yet",
 "太长了，删短一点": "Too long, please shorten it",
 "发得太快了，过十分钟再发": "Too many at once. Try again in ten minutes",
 "今天收到的太多了，明天再发": "Too many today. Try again tomorrow",
 "这条意见已经删掉了": "This one has been deleted",
 "图片存满了，先只发文字": "Image storage is full. Send text only for now",
 "这张图片传不了，换一张": "This image cannot be sent. Try another one"
}
const tr=s=>en?EN[s]??s:s
if(en){document.documentElement.lang='en';document.title='GluB feedback';for(const e of document.querySelectorAll('[data-en]'))e.textContent=e.dataset.en;for(const a of document.querySelectorAll('a[href="../"]'))a.href='../en/'}
const API='https://vkhqzybldluqbvvsxwhz.supabase.co/rest/v1/rpc/',KEY='sb_publishable_LZ60RibDTLUFjC6qe_njFg_wC1GWHFN' // 公开用的钥匙，只能调下面几个函数
const $=s=>document.querySelector(s),mk=(t,c,x)=>{const e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e}
const store={get(k){try{return JSON.parse(localStorage.getItem('glub-'+k))}catch{return null}},set(k,v){try{localStorage.setItem('glub-'+k,JSON.stringify(v))}catch{}}}
async function call(name,body={},wait=30000){
  let r
  try{r=await fetch(API+name,{method:'POST',headers:{apikey:KEY,'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(wait)})}
  catch{throw Error(tr('没连上，检查一下网络再试'))}
  const data=await r.json().catch(()=>null)
  if(!r.ok)throw Error(data?.code==='P0001'?tr(data.message):tr('出错了，过一会儿再试'))
  return data
}
const NAMES={new:tr('等作者看'),ok:tr('会改'),done:tr('已改好'),hold:tr('先放着'),no:tr('这次不做')}
const when=t=>new Date(t).toLocaleString(en?'en-GB':'zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})
const fromUrl=new URLSearchParams(location.hash.slice(1)).get('k')
addEventListener('hashchange',()=>{if(location.hash.includes('k='))location.reload()}) // 已经开着这页时再贴审核链接
if(fromUrl){store.set('key',fromUrl);history.replaceState(null,'',location.pathname+location.search)}
let key=store.get('key'),owner=false,posts=[],show='all',seen=''
let token=store.get('token');if(!token){token=crypto.randomUUID()+crypto.randomUUID();store.set('token',token)}
const mine=new Set(store.get('mine')??[])

// 截图缩到一千六以内再传，原图太大
async function shrink(file){
  const img=await createImageBitmap(file).catch(()=>{throw Error(tr('这张图片读不出来，换一张'))})
  for(let side=1600,q=.82;side>300;side*=.75,q=.7){
    const k=Math.min(1,side/Math.max(img.width,img.height)),c=document.createElement('canvas')
    c.width=Math.max(1,Math.round(img.width*k));c.height=Math.max(1,Math.round(img.height*k))
    const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);g.drawImage(img,0,0,c.width,c.height)
    const url=c.toDataURL('image/jpeg',q);if(url.length<590000)return url
  }
  throw Error(tr('这张图片太大了'))
}
const big=$('#big');big.onclick=()=>big.close()
const loaded=new Map()
function picture(id){
  const b=mk('button'),i=mk('img');b.type='button';b.title=tr('放大');i.alt=tr('截图')
  const fetchIt=()=>{
    b.replaceChildren(i);if(!loaded.has(id))loaded.set(id,call('picture',{p_id:id}))
    loaded.get(id).then(src=>{if(/^data:image\/jpeg;base64,/.test(src??''))i.src=src},()=>{loaded.delete(id);b.textContent=tr('没读到，点一下再试')})
  }
  b.append(i);b.onclick=()=>{if(i.src){big.firstChild.src=i.src;big.showModal()}else fetchIt()};b.fetchIt=fetchIt;near.observe(b);return b
}
// 滚到附近才下载，省流量
const near=new IntersectionObserver(es=>{for(const e of es)if(e.isIntersecting){near.unobserve(e.target);e.target.fetchIt()}},{rootMargin:'300px'})

// 发意见
const form=$('#form'),FIELDS=['name','body','stuck','expected','habit'],draft=store.get('draft')??{};let shots=[],busy=0
for(const f of FIELDS){$('#'+f).value=draft[f]??'';$('#'+f).oninput=e=>{draft[f]=e.target.value;store.set('draft',draft)}}
const tell=(t,good)=>{$('#msg').textContent=t;$('#msg').classList.toggle('good',!!good)}
function paintShots(){$('#pics').replaceChildren(...shots.map((s,n)=>{const b=mk('button'),i=mk('img');b.type='button';b.title=tr('点一下去掉');i.src=s;i.alt=tr('要发的截图，点一下去掉');b.append(i);b.onclick=()=>{shots.splice(n,1);paintShots()};return b}));$('#pick').hidden=shots.length>=3}
async function add(files){for(const f of [...files].filter(f=>f.type.startsWith('image/'))){if(shots.length>=3){tell(tr('最多三张图'));break}try{const s=await shrink(f);if(shots.length<3)shots.push(s);tell('')}catch(e){tell(e.message)}paintShots()}}
$('#pick').onclick=()=>$('#file').click();$('#file').onchange=e=>{add(e.target.files).then(()=>{e.target.value=''})}
form.onpaste=e=>{if(e.clipboardData.files.length){e.preventDefault();add(e.clipboardData.files)}}
form.ondragover=e=>e.preventDefault();form.ondrop=e=>{if(e.dataTransfer.files.length){e.preventDefault();add(e.dataTransfer.files)}}
const keep=id=>{mine.add(id);store.set('mine',[...mine])}
form.onsubmit=async e=>{
  e.preventDefault();if(busy)return;busy=1;$('#send').disabled=true;tell(tr('正在发…'),true)
  const sent=[...shots],lock=on=>{for(const f of FIELDS)$('#'+f).readOnly=on};lock(true) // 发的时候不让改，不然后写的会被一起清掉
  try{
    keep(await call('say',{p_name:$('#name').value,p_body:$('#body').value,p_token:token,p_stuck:$('#stuck').value,p_expected:$('#expected').value,p_habit:$('#habit').value,p_images:sent},120000))
    for(const f of FIELDS)if(f!=='name'){$('#'+f).value='';draft[f]=''}
    store.set('draft',draft);shots=shots.filter(s=>!sent.includes(s));paintShots();show='all';tell(tr('收到了，谢谢！就在下面。'),true);load()
  }catch(err){tell(err.message+tr('。写的内容还在。'))}
  lock(false);busy=0;$('#send').disabled=false
}

// 每条意见的框只建一次，重读时只换里面会变的，正在写的补充不会丢
const cards=new Map()
const sure=(b,go)=>{b.onclick=async()=>{if(!b.dataset.sure){const t=b.textContent;b.dataset.sure=1;b.textContent=tr('确定删掉？');setTimeout(()=>{delete b.dataset.sure;if(!b.disabled&&b.textContent===tr('确定删掉？'))b.textContent=t},3000);return}b.disabled=true;let ok=false;try{ok=await go()}catch{}b.disabled=false;if(ok)load();else b.textContent=tr('没删掉，再试一次')}}
function text(p){
  const box=mk('div'),top=mk('div','top');top.append(mk('b','',p.name),mk('span','',when(p.at)))
  if(!p.parent)top.append(mk('span','tag '+p.status,NAMES[p.status]??''))
  box.append(top,mk('p','',p.body))
  for(const [k,n] of [['stuck',tr('第一次卡在')],['expected',tr('以为会怎样，结果怎样')],['habit',tr('平时用')]])if(p[k]){const m=mk('p','more');m.append(mk('b','',n),p[k]);box.append(m)}
  const pics=mk('div','pics');pics.append(...p.images.map(picture));box.append(pics)
  return box
}
function card(p){
  let c=cards.get(p.id);if(c)return c
  const el=mk('article','post'),view=mk('div'),open=mk('button','link',tr('补充一句')),box=mk('form'),area=mk('textarea'),bar=mk('div','bar'),send=mk('button','btn small',tr('发出去')),msg=mk('span','msg')
  open.type='button';box.hidden=true;area.maxLength=2000;area.setAttribute('aria-label',tr('补充一句'));msg.setAttribute('role','status');bar.append(send,msg);box.append(area,bar)
  open.onclick=()=>{box.hidden=!box.hidden;open.textContent=box.hidden?tr('补充一句'):tr('收起');if(!box.hidden)area.focus()}
  box.onsubmit=async e=>{
    e.preventDefault();if(send.disabled||!area.value.trim())return
    if(!$('#name').value.trim()){msg.textContent=tr('先在最上面填个称呼');return}
    send.disabled=area.readOnly=true
    try{keep(await call('say',{p_name:$('#name').value,p_body:area.value,p_token:token,p_parent:p.id},120000));area.value='';msg.textContent='';open.onclick();load()}catch(err){msg.textContent=err.message}
    send.disabled=area.readOnly=false
  }
  el.append(view,open,box);c={el,view,note:p.note};cards.set(p.id,c)
  if(owner){
    const j=mk('div','judge'),row=mk('div','bar'),note=mk('textarea'),say=mk('span','msg');c.marks=[]
    note.rows=1;note.maxLength=1000;note.placeholder=tr('想补一句就写，朋友看得到');note.setAttribute('aria-label',tr('给这条写一句'));c.area=note;say.setAttribute('role','status')
    const save=async(status)=>{say.textContent='';try{if(!await call('judge',{p_key:key,p_id:p.id,p_status:status,p_note:note.value===c.note?null:note.value,p_seen:c.last}))throw Error(tr('没存上，用审核链接重新打开一次'));say.textContent=tr('存好了');say.className='msg good';load()}catch(e){say.className='msg';say.textContent=e.message}}
    for(const [s,n] of [['ok',tr('通过')],['hold',tr('先放着')],['no',tr('不做')]]){const b=mk('button','btn plain small',n);b.type='button';b.onclick=()=>save(s);c.marks.push([s,b]);row.append(b)}
    const del=mk('button','link',tr('删掉'));del.type='button';sure(del,()=>call('judge',{p_key:key,p_id:p.id,p_delete:true}))
    note.onchange=()=>save(null);row.append(del,say);j.append(row,note);el.append(j)
  }
  return c
}
const late=(p,kids)=>p.decided_at&&kids.some(k=>k.id>p.seen) // 审完之后又有人补充
function paint(){
  const tops=posts.filter(p=>!p.parent).sort((a,b)=>b.id-a.id),kids=id=>posts.filter(p=>p.parent===id)
  const groups=[['all',tr('全部'),()=>true],...(owner?[['todo',tr('要你看'),p=>p.status==='new'||late(p,kids(p.id))]]:[]),...Object.entries(NAMES).filter(([k])=>!owner||k!=='new').map(([k,n])=>[k,n,p=>p.status===k])].map(g=>[...g,tops.filter(g[2])]).filter(g=>g[0]==='all'||g[0]==='todo'||g[3].length)
  if(!groups.some(g=>g[0]===show))show='all'
  const focus=document.activeElement?.id
  $('#filter').replaceChildren(...groups.map(([k,n,,l])=>{const b=mk('button','',n+' '+l.length);b.type='button';b.id='f-'+k;b.setAttribute('aria-pressed',show===k);b.onclick=()=>{show=k;paint();$('#f-'+k)?.focus()};return b}))
  if(focus?.startsWith('f-'))document.getElementById(focus)?.focus()
  const list=groups.find(g=>g[0]===show)[3],box=$('#list')
  for(const [id,c] of cards)if(!list.some(p=>p.id===id)){c.el.remove();if(!tops.some(p=>p.id===id))cards.delete(id)}
  list.forEach((p,n)=>{
    const c=card(p),ks=kids(p.id),sig=JSON.stringify([p,ks])
    if(c.sig!==sig){
      c.sig=sig;c.last=Math.max(p.id,...ks.map(k=>k.id)) // 只认已经显示出来的
      if(c.area){if(c.sig0==null||c.area.value===c.note)c.area.value=p.note;c.sig0=1;c.note=p.note} // 没动过才换成新的
      const v=text(p)
      const undo=(k,at)=>{if(mine.has(k.id)&&(k.parent?!(p.seen>=k.id):p.status==='new'&&ks.every(x=>mine.has(x.id)))){const b=mk('button','link',tr('删掉我写的'));b.type='button';sure(b,()=>call('take_back',{p_id:k.id,p_token:token}));at.append(b)}}
      undo(p,v)
      for(const k of ks){const d=mk('div','kid'+(late(p,[k])?' fresh':''));d.append(text(k));undo(k,d);if(owner){const b=mk('button','link',tr('删掉这句'));b.type='button';sure(b,()=>call('judge',{p_key:key,p_id:k.id,p_delete:true}));d.append(b)}v.append(d)}
      for(const [who,t] of [[tr('作者'),p.note],[tr('改动说明'),p.reply]])if(t){const d=mk('div','answer');d.append(mk('div','top',who),mk('p','',t));v.append(d)}
      c.view.replaceChildren(v);c.marks?.forEach(([s,b])=>b.setAttribute('aria-pressed',p.status===s))
    }
    if(box.children[n]!==c.el)box.insertBefore(c.el,box.children[n]??null)
  })
  $('#state').textContent=tops.length?list.length?'':tr('这里没有了。'):owner?tr('还没人写。有人写了会出现在这里，每条下面有「通过」按钮。'):tr('还没人写，你来第一个。')
}
let turn=0
const fresh=mk('button','btn plain small',tr('有新内容，点这里显示'));fresh.type='button';fresh.hidden=true;fresh.onclick=()=>load();$('#list').before(fresh)
// auto=自己定时刷新。作者审核时不自动换内容，免得按钮挪位点错、没看过的也算看过
async function load(auto){
  const my=++turn
  try{const got=await call('feed');if(my!==turn)return;const s=JSON.stringify(got);if(auto&&owner&&seen&&s!==seen){fresh.hidden=false;return}fresh.hidden=true;posts=got;if(s!==seen){seen=s;paint()}else if($('#state').dataset.bad)paint();delete $('#state').dataset.bad}
  catch(e){if(my===turn){$('#state').dataset.bad=1;$('#state').textContent=posts.length?tr('刚才没刷新成功，下面是上一次读到的。'):e.message+(en?'.':'。')}}
}
// 审核模式：换标题、收起填写框；没验成也要说出来，不能悄悄变回普通页
const gate=$('#owner'),gateBtn=(t,f)=>{const b=mk('button','btn plain small',t);b.type='button';b.onclick=f;return b}
const leave=()=>{store.set('key',null);location.reload()}
async function enter(){
  gate.hidden=false;gate.replaceChildren(tr('正在打开审核模式…'))
  try{owner=await call('judge',{p_key:key})}catch(e){gate.replaceChildren(e.message+(en?'. ':'。'),gateBtn(tr('再试一次'),enter),gateBtn(tr('看普通页'),leave));return}
  if(!owner){gate.replaceChildren(tr('审核链接不对'),' ',gateBtn(tr('看普通页'),leave));return}
  show='todo';document.title=$('h1').textContent=tr('审核朋友的意见');document.body.classList.add('owner')
  gate.replaceChildren(tr('只有你能看到这一页。点「通过」的，AI 才会去改。这台设备已经记住，以后直接打开普通网址也是审核页。'),' ',gateBtn(tr('退出审核'),leave))
  cards.clear();$('#list').replaceChildren();if(seen)paint()
}
if(key)await enter()
load();setInterval(()=>{if(!document.hidden)load(true)},30000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)load(true)})
