import {lstat,mkdtemp,realpath,rm} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type {IpcMain,IpcMainInvokeEvent,WebContents} from 'electron'
import {fail,mainDocumentAllowed,readSelection,runLocalJson,sameFile,type Analysis,type FileGrant,type Runtime} from './pono-bars-bridge.ts'
type Row=Record<string,unknown>
type Meta={symbol:string;source:string;period:'daily'|'weekly'|'monthly'}
type Grant=FileGrant&{owner:WebContents;release:()=>void;timer:ReturnType<typeof setTimeout>;dir?:string;meta?:Meta; manifest?:Row;retired?:boolean}
type Options={expectedUrl:()=>string;isWindowTrusted:(e:IpcMainInvokeEvent)=>boolean;pick:(e:IpcMainInvokeEvent)=>Promise<string|null>;skillDir:()=>string;runtime:()=>Promise<Runtime|null>}
const schema='pono-session-date-index-v1',mode='session-date-indexed',cap=2_000_000,limit=120
const row=(x:unknown):Row|null=>x&&typeof x==='object'&&!Array.isArray(x)?x as Row:null
const label=(x:unknown,n:number):x is string=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=n&&!/[\p{C}\p{Zl}\p{Zp}]/u.test(x)
const integer=(x:unknown,lo=0,hi=cap):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=lo&&x<=hi
const finite=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)
export function sessionDate(x:unknown):x is string {
  if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x))return false
  const [y,m,d]=x.split('-').map(Number)
  const days=[31,y%4===0&&(y%100!==0||y%400===0)?29:28,31,30,31,30,31,31,30,31,30,31]
  return y>=1&&m>=1&&m<=12&&d>=1&&d<=days[m-1]
}
function metadata(v:Row):Meta|null {
  if(!label(v.symbol,128)||!label(v.source,240)||!['daily','weekly','monthly'].includes(String(v.period))||v.confirmedClosed!==true)return null
  return {symbol:v.symbol.toUpperCase(),source:v.source,period:v.period as Meta['period']}
}
const metaArgs=(m:Meta)=>['--symbol='+m.symbol,'--source='+m.source,'--period='+m.period]
function cleanManifest(v:Row,m:Meta):Row|null{
  if(v.schema!==schema||v.mode!==mode||v.state!=='ready'||v.symbol!==m.symbol||v.source!==m.source||v.period!==m.period||
    v.coverage!=='observed-only'||!integer(v.count,1)||!integer(v.duplicates,0,cap-v.count)||!sessionDate(v.first_date)||!sessionDate(v.last_date)||
    v.first_date>v.last_date)return null
  return {schema,mode,state:'ready',...m,count:v.count,duplicates:v.duplicates,first_date:v.first_date,last_date:v.last_date,coverage:'observed-only'}
}
function cleanPage(v:Row,m:Meta,start:string,end:string,manifest:Row,direction:unknown,cursor:unknown):Row|null{
  if(v.schema!==schema||v.mode!==mode||v.symbol!==m.symbol||v.source!==m.source||v.period!==m.period||
    v.start_date!==start||v.end_date_inclusive!==end||!Array.isArray(v.bars)||v.bars.length>limit)return null
  const coverage=row(v.coverage)
  if(!coverage||coverage.status!=='observed-only'||coverage.observed_count!==v.bars.length||
    !integer(coverage.duplicates,0,Number(manifest.duplicates)))return null
  const bars:Row[]=[];let last=''
  for(const raw of v.bars){
    const b=row(raw)
    if(!b||!sessionDate(b.session_date)||b.session_date<start||b.session_date>end||b.session_date<=last||
       (typeof cursor==='string'&&(direction==='backward'?b.session_date>=cursor:b.session_date<=cursor))||
       !finite(b.open)||!finite(b.high)||!finite(b.low)||!finite(b.close)||b.low>Math.min(b.open,b.close)||b.high<Math.max(b.open,b.close)||
       !(b.volume===null||finite(b.volume)&&b.volume>=0))return null
    last=b.session_date;bars.push({session_date:b.session_date,open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume})
  }
  const first=bars[0]?.session_date??null,lastDate=bars.at(-1)?.session_date??null
  const explicit=direction!==undefined,old=v.older_cursor,newer=v.newer_cursor,next=v.next_start_date
  if(v.first_date!==first||v.last_date!==lastDate||
    (explicit&&old!==null&&(!sessionDate(old)||old!==first||old<=start))||
    (explicit&&newer!==null&&(!sessionDate(newer)||newer!==lastDate||newer>=end))||
    (next!==null&&(!sessionDate(next)||!bars.length||next<=last||next>end||(!explicit&&bars.length!==limit)))||
    (explicit&&(newer===null)!==(next===null))||
    (!bars.length&&(next!==null||explicit&&(old!==null||newer!==null))))return null
  const backwards=direction==='backward'
  if(explicit&&bars.length&&(
    (!cursor&&(backwards?newer!==null:old!==null))||
    (cursor&&(backwards?newer===null||next!==cursor:old===null))||
    (bars.length<limit&&(backwards?old!==null:newer!==null))))return null
  return {schema,mode,...m,start_date:start,end_date_inclusive:end,first_date:first,last_date:lastDate,next_start_date:next,
    ...(explicit?{older_cursor:old,newer_cursor:newer}:{}),
    bars,coverage:{status:'observed-only',observed_count:bars.length,duplicates:coverage.duplicates}}
}
export function registerPonoSessionDateIpc(ipc:Pick<IpcMain,'handle'>,options:Options):()=>void {
  const grants=new Map<WebContents,Grant>();let generation=0
  let active:{owner:WebContents;controller:AbortController;grant?:Grant}|undefined
  const permitted=(e:IpcMainInvokeEvent)=>options.isWindowTrusted(e)&&mainDocumentAllowed(e,options.expectedUrl)
  const denied=()=>fail('not-allowed','Open the main desktop Price History workspace.')
  const expired=()=>fail('selection-expired','Choose the session-date file again.')
  const busy=()=>fail('busy','Wait for the current session-date operation.')
  const invalid=()=>fail('invalid-options','Confirm the exact symbol, source, native period, closed bars and inclusive dates.')
  const changed=()=>fail('file-changed','The selected session-date file changed. Select it again.')
  const clear=async(g:Grant)=>{if(g.dir)await rm(g.dir,{recursive:true,force:true,maxRetries:3,retryDelay:150}).catch(()=>{});g.dir=undefined;g.meta=undefined;g.manifest=undefined}
  const dispose=(g:Grant)=>{
    g.retired=true;clearTimeout(g.timer);g.owner.removeListener('destroyed',g.release)
    if(grants.get(g.owner)===g)grants.delete(g.owner)
    if(active?.grant===g)active.controller.abort();else void clear(g)
  }
  const touch=(g:Grant)=>{clearTimeout(g.timer);g.expires=Date.now()+30*60_000;g.timer=setTimeout(()=>dispose(g),30*60_000);g.timer.unref()}
  const unchanged=async(g:Grant)=>{try{const s=await lstat(g.file,{bigint:true});return s.isFile()&&sameFile(s,g.identity)&&await realpath(g.file)===g.file}catch{return false}}
  ipc.handle('hermes:pono-session-date:pick',async e=>{
    if(!permitted(e))return denied();if(active)return busy()
    const gen=generation,controller=new AbortController();active={owner:e.sender,controller}
    const stop=()=>controller.abort();e.sender.once('destroyed',stop)
    try{
      const file=await options.pick(e)
      if(!permitted(e)||gen!==generation)return expired()
      if(controller.signal.aborted)return fail('cancelled','No session-date file selected.')
      if(!file||controller.signal.aborted)return fail('cancelled','No session-date file selected.')
      const f=await readSelection(file,512n*1024n*1024n)
      if(!permitted(e)||gen!==generation)return expired()
      if(controller.signal.aborted)return fail('cancelled','No session-date file selected.')
      if(!f||f.format==='txt'||f.identity.size<=0n)return fail('invalid-file','Choose a nonempty date-only CSV or Parquet up to 512 MiB.')
      const old=grants.get(e.sender);if(old)dispose(old)
      const timer=setTimeout(()=>{},0),g:Grant={...f,owner:e.sender,timer,release:()=>dispose(g)}
      grants.set(e.sender,g);e.sender.once('destroyed',g.release);touch(g)
      return {ok:true,selection:{token:g.token,name:path.basename(g.file).replace(/[\p{C}\p{Zl}\p{Zp}]/gu,' ').slice(0,180),format:g.format}}
    }catch{return fail('invalid-file','The selected session-date file could not be opened.')}finally{e.sender.removeListener('destroyed',stop);active=undefined}
  })
  ipc.handle('hermes:pono-session-date:release',(e,token)=>{
    if(!permitted(e))return false;const g=grants.get(e.sender);if(!g||g.token!==token)return false;dispose(g);return true
  })
  ipc.handle('hermes:pono-session-date:cancel',e=>{
    if(!permitted(e)||active?.owner!==e.sender)return false;active.controller.abort();return true
  })
  async function operation(e:IpcMainInvokeEvent,raw:unknown,build:boolean):Promise<Analysis>{
    if(!permitted(e))return denied();if(active)return busy()
    const v=row(raw)
    if(!v||Object.keys(v).some(k=>!(build?['token','symbol','source','period','confirmedClosed']:['token','start','end','direction','cursor']).includes(k)))return invalid()
    const g=grants.get(e.sender)
    if(!g||g.token!==v.token||Date.now()>=g.expires)return expired()
    const m=build?metadata(v):g.meta
    if(!m||(!build&&(!g.dir||!g.manifest||!sessionDate(v.start)||!sessionDate(v.end)||v.start>v.end)))return invalid()
    if(!build&&((v.direction!==undefined&&v.direction!=='forward'&&v.direction!=='backward')||
      (v.cursor!==undefined&&(v.direction===undefined||!sessionDate(v.cursor)||
        v.cursor<(v.start as string)||v.cursor>(v.end as string)))))return invalid()
    const controller=new AbortController(),gen=generation;active={owner:e.sender,controller,grant:g};touch(g)
    const current=()=>!controller.signal.aborted&&gen===generation&&permitted(e)&&grants.get(e.sender)===g
    try{
      if(!await unchanged(g)){dispose(g);return changed()}
      if(!current())return controller.signal.aborted&&gen===generation&&grants.get(e.sender)===g?fail('cancelled','Session-date operation stopped.'):expired()
      const runtime=await options.runtime()
      if(!current())return controller.signal.aborted&&gen===generation&&grants.get(e.sender)===g?fail('cancelled','Session-date operation stopped.'):expired()
      if(!runtime||!path.isAbsolute(runtime.python))return fail('runtime','Local Python is unavailable.')
      if(build){await clear(g);if(!current())return controller.signal.aborted&&gen===generation&&grants.get(e.sender)===g?fail('cancelled','Session-date operation stopped.'):expired();g.dir=await mkdtemp(path.join(os.tmpdir(),'pono-session-date-'))}
      if(!current()||!g.dir)return expired()
      const result=await runLocalJson({runtime,script:path.join(options.skillDir(),'scripts','session_date_index.py'),trustedSiblingImport:true,
        args:[build?'build':'query',g.file,'--index='+path.join(g.dir,'sessions.sqlite3'),...metaArgs(m),
          ...(build?[]:['--start='+v.start,'--end='+v.end,'--limit='+limit,...(v.direction?['--direction='+v.direction]:[]),...(v.cursor?['--cursor='+v.cursor]:[])])],signal:controller.signal,ms:180_000,limit:128*1024,
        failure:stderr=>/pyarrow/i.test(stderr)?fail('parquet-runtime','Parquet requires local PyArrow. CSV works without it.'):
          fail('invalid-bars','Check exact YYYY-MM-DD labels, closed OHLC bars, symbol, source, native period and duplicates.')})
      if(!current())return controller.signal.aborted&&gen===generation&&grants.get(e.sender)===g?fail('cancelled','Session-date operation stopped.'):expired()
      if(!result.ok)return result
      if(!await unchanged(g)){dispose(g);return changed()}
      if(!current())return controller.signal.aborted&&gen===generation&&grants.get(e.sender)===g?fail('cancelled','Session-date operation stopped.'):expired()
      const clean=build?cleanManifest(result.result,m):cleanPage(result.result,m,v.start as string,v.end as string,g.manifest!,v.direction,v.cursor)
      if(!clean)return fail('invalid-output','The session-date reader returned an invalid result.')
      if(build){g.meta=m;g.manifest=clean}
      return {ok:true,result:clean}
    }catch{return fail('analysis-failed','The session-date index could not be opened.')}
    finally{if(g.retired||build&&!g.manifest)await clear(g);active=undefined}
  }
  ipc.handle('hermes:pono-session-date:build',(e,v)=>operation(e,v,true))
  ipc.handle('hermes:pono-session-date:query',(e,v)=>operation(e,v,false))
  return ()=>{generation++;active?.controller.abort();for(const g of grants.values())dispose(g)}
}
