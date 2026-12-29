import fs from 'node:fs/promises'
import path from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'

const win=process.platform==='win32'
const name=cmd=>path.basename(cmd).toLowerCase().replace(/\.exe$/,'')
export function register(p,home,cmd){
  if(!home||!p.pid)return
  const dir=path.join(home,'children'),file=path.join(dir,p.pid+'.json')
  const data=JSON.stringify({pid:p.pid,at:Date.now(),name:path.basename(cmd)})
  const saved=fs.mkdir(dir,{recursive:true}).then(()=>fs.writeFile(file,data)).catch(()=>{})
  p.once('exit',()=>saved.then(()=>fs.unlink(file)).catch(()=>{}))
}

async function snapshot(signal){
  const ps=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
  const code=`
    $ErrorActionPreference='Stop'
    [Console]::OutputEncoding=[Text.Encoding]::UTF8
    try { $rows=Get-CimInstance Win32_Process } catch {
      # CIM may be disabled; read parent ids from basic process info.
      Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class ParentInfo {
  [DllImport("ntdll.dll")]
  static extern int NtQueryInformationProcess(IntPtr handle, int kind, [Out] IntPtr[] data, int size, out int used);
  public static int Parent(IntPtr handle) {
    var data = new IntPtr[6];
    int used;
    return NtQueryInformationProcess(handle, 0, data, 6*IntPtr.Size, out used)==0 ? data[5].ToInt32() : -1;
  }
}
'@
      Get-Process | ForEach-Object {
        $id=$_.Id
        try {
          $parent=[ParentInfo]::Parent($_.Handle)
          @($_.Id,$parent,([DateTimeOffset]$_.StartTime).ToUnixTimeMilliseconds(),$_.ProcessName) | ConvertTo-Json -Compress
        } catch { @($id,-1,0,'') | ConvertTo-Json -Compress }
      }
      exit
    }
    $rows | ForEach-Object {
      @($_.ProcessId,$_.ParentProcessId,([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds(),$_.Name) | ConvertTo-Json -Compress
    }`
  const {stdout}=await promisify(execFile)(ps,['-NoProfile','-NonInteractive','-Command',code],
    {windowsHide:true,signal,maxBuffer:16*1024*1024})
  return stdout.trim().split(/\r?\n/).map(line=>{
    const [pid,parent,at,name]=JSON.parse(line)
    return {pid,parent,at,name}
  })
}

export function tree(root,rows){
  const live=rows.find(r=>r.pid===root.pid)
  // Windows 会重复用编号：登记的那个不在了，就认不准谁是它的子进程，一个都不动，免得误停别的程序。
  if(!live||Math.abs(live.at-root.at)>3000||name(live.name)!==name(root.name))return []
  const queue=[live],seen=new Set([root.pid])
  for(const parent of queue)for(const row of rows){
    if(row.parent===parent.pid&&row.at>=parent.at&&!seen.has(row.pid)){
      seen.add(row.pid)
      queue.push(row)
    }
  }
  return queue.reverse()
}

export async function cleanupChildren(home,log){
  const dir=path.join(home,'children'),controller=new AbortController()
  const end=Date.now()+8000
  let timer
  async function clean(){
    const files=(await fs.readdir(dir)).filter(f=>/^\d+\.json$/.test(f))
    if(!files.length)return
    log('leftover: check '+files.length)
    let rows
    for(const file of files){
      const full=path.join(dir,file)
      let root
      try{root=JSON.parse(await fs.readFile(full,'utf8'))}catch(e){
        if(!(e instanceof SyntaxError))throw e
      }
      if(Date.now()>=end)return
      if(root&&Number.isSafeInteger(root.pid)&&root.pid>0&&file===root.pid+'.json'&&
        Number.isFinite(root.at)&&root.at>0&&typeof root.name==='string'&&root.name&&win){
        rows??=await snapshot(controller.signal)
        const targets=tree(root,rows)
        if(!targets.length)log('leftover: skip '+root.pid)
        let failed=false
        for(const {pid} of targets){
          if(Date.now()>=end||controller.signal.aborted)return
          if(pid<=0||pid===process.pid)continue
          try{process.kill(pid,'SIGKILL');log('leftover: stopped '+pid)}
          catch(e){if(e.code!=='ESRCH'){failed=true;log('leftover: failed '+pid+' '+e.code)}}
        }
        if(failed)continue
      }else log('leftover: ignored '+file)
      if(controller.signal.aborted)return
      await fs.unlink(full)
    }
  }
  try{
    await Promise.race([clean(),new Promise(done=>{
      timer=setTimeout(()=>{controller.abort();log('leftover: timeout');done()},8000)
    })])
  }catch(e){if(e.code!=='ENOENT')log('leftover: error '+e.message)}
  finally{clearTimeout(timer)}
}
