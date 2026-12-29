export const image=b=>/^(?:input_)?image$/i.test(b?.type)
export function preview(o){
  if(!Array.isArray(o)||!o.some(image))return o
  return [...o.filter(image).map(()=>({type:'image'})),...o.filter(b=>!image(b))]
}
export const codexOutput=x=>x.aggregated_output??x.stdout??x.result??x.output
