export const image=b=>/^(?:input_)?image$/i.test(b?.type)
export function preview(o){
  if(!Array.isArray(o)||!o.some(image))return o
  return [...o.filter(image).map(()=>({type:'image'})),...o.filter(b=>!image(b))]
}
// GPT 画的图：记录里是图片本身的编码，或者只有存在本机的位置
export const drawn=x=>x?.type==='Extension'&&/^image_gen\b/.test(x.kind??'')
const KIND={iVBOR:'png','/9j/':'jpeg',UklGR:'webp',R0lGO:'gif'}
function drawing(x){
  if(x.failure||!x.result&&!x.savedPath)return x.failure?.message??(x.failure?JSON.stringify(x.failure):'')
  const kind=KIND[Object.keys(KIND).find(k=>x.result?.startsWith(k))]
  return [{type:'image',...kind?{image_url:'data:image/'+kind+';base64,'+x.result}:{path:x.savedPath}}]
}
export const codexOutput=x=>drawn(x)?drawing(x):x.aggregated_output??x.stdout??x.result??x.output
