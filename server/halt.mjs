// 线程正在读写数据库时直接 terminate，Node 24.16 会让整个进程崩掉（V8 致命错误）。
// 先请它干完手上这一下自己退，太久没动静才硬停。
export async function halt(worker,ms=3000){
  if(!worker||worker.threadId<0)return
  const gone=new Promise(resolve=>worker.once('exit',resolve))
  worker.postMessage('stop')
  const timer=setTimeout(()=>worker.terminate(),ms)
  await gone
  clearTimeout(timer)
}
