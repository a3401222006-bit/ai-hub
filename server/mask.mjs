// 前面不能是字母数字，后面要够长，免得把 task-list、risk-… 这类普通词遮掉
const secret=/-----BEGIN [^-\r\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\r\n]*PRIVATE KEY-----|$)|\bBearer\s+[\w.+/~=-]{16,}|(?<![\w-])(?:sk-[\w-]{16,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|AKIA[0-9A-Z]{16}|AIza[\w-]{30,}|xox[a-z]-[\w-]{10,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]+)/g
export function mask(s){
  if(typeof s!=='string')return s
  if(s.length<8)return s // 凭证没有这么短的；列表里成千上万个短词不用逐个查
  const k=process.env.TYPESAFE_API_KEY
  return (k?s.replaceAll(k,'[已遮住]'):s).replace(secret,'[已遮住]')
}
