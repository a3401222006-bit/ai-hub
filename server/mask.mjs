// 前面不能是字母数字，后面要够长，免得把 task-list、risk-… 这类普通词遮掉
const secret=/-----BEGIN [^-\r\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\r\n]*PRIVATE KEY-----|$)|\bBearer\s+[\w.+/~=-]{16,}|(?<![\w-])(?:sk-[\w-]{16,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|AKIA[0-9A-Z]{16}|AIza[\w-]{30,}|xox[a-z]-[\w-]{10,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]+)/g
export function mask(s){
  if(typeof s!=='string')return s
  const key=process.env.TYPESAFE_API_KEY
  return (key?s.replaceAll(key,'[已遮住]'):s).replace(secret,'[已遮住]')
}
