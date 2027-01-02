// 原厂程序会把系统提示直接贴在用户那句话的开头，也不另做标记。整段切出来，剩下的才是用户说的。
// 只认开头的、有头有尾的；用户粘贴的内容在 <pasted_content> 里，话中间提到的标签也不动。
const FILES=/^\s*(?:@"[^"\n]*"\s*)*/
const NOTE=/(<([a-z]+(?:-[a-z]+)*-(?:reminder|notification|context|event|caveat))(?:\s[^<>]*)?>[\s\S]*?<\/\2>|<artifact-content-authored-by-others\/>)\s*/y
export function split(text){
  const all=text??'',files=FILES.exec(all)[0],notes=[]
  let at=files.length,m
  while((NOTE.lastIndex=at,m=NOTE.exec(all))){notes.push(m[1]);at=NOTE.lastIndex} // 记位置往后走，不反复拼字符串：几万个标签连着也不会吃光内存
  return {said:notes.length?(files+all.slice(at)).trim():all,notes}
}
