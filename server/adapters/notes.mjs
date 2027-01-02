// 原厂程序会把系统提示直接贴在用户那句话的开头，也不另做标记。整段切出来，剩下的才是用户说的。
// 只认开头的、有头有尾的；用户粘贴的内容在 <pasted_content> 里，话中间提到的标签也不动。
const NOTE=/^(\s*(?:@"[^"\n]*"\s*)*)(<([a-z]+(?:-[a-z]+)*-(?:reminder|notification|context|event|caveat))(?:\s[^<>]*)?>[\s\S]*?<\/\3>|<artifact-content-authored-by-others\/>)\s*/
export function split(text){
  let said=text??'',m
  const notes=[]
  while((m=NOTE.exec(said))){notes.push(m[2]);said=m[1]+said.slice(m[0].length)}
  return {said:notes.length?said.trim():said,notes}
}
