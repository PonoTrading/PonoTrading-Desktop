import { lstat, mkdtemp, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron'
import { type Analysis, type FileGrant, type Runtime, fail, mainDocumentAllowed, readSelection, runLocalJson, sameFile } from './pono-bars-bridge.ts'

type Role = 'left' | 'right'
type Row = Record<string, unknown>
type Scope = { left?: FileGrant; right?: FileGrant; release: () => void }
type Options = {
  expectedUrl: () => string
  isWindowTrusted: (event: IpcMainInvokeEvent) => boolean
  pick: (event: IpcMainInvokeEvent, role: Role) => Promise<string | null>
  skillDir: () => string
  runtime: () => Promise<Runtime | null>
}
const cap = 2n * 1024n * 1024n * 1024n
const countCap = 2_000_000
const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/
const utc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+00:00$/
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const controls = /[\p{C}\p{Zl}\p{Zp}]/u
const obj = (v: unknown): Row | null => v && typeof v === 'object' && !Array.isArray(v) ? v as Row : null
const label = (v: unknown, n: number): v is string => typeof v === 'string' && v.trim() === v && v.length > 0 && v.length <= n && !controls.test(v)
const integer = (v: unknown, lo = 0, hi = Number.MAX_SAFE_INTEGER): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= lo && v <= hi
const timestamp = (v: unknown, pattern = utc): v is string => typeof v === 'string' && pattern.test(v) && Number.isFinite(Date.parse(v))
const distinct = (a: FileGrant,b: FileGrant) => a.file !== b.file && !(a.identity.dev === b.identity.dev && a.identity.ino === b.identity.ino)

export function comparisonOptions(raw: unknown) {
  const v = obj(raw)
  if (!v || Object.keys(v).some(k => !['leftToken','rightToken','leftSymbol','rightSymbol','leftSeries','rightSeries','seconds','start','end','confirmedClosed'].includes(k))) return null
  const { leftToken,rightToken,leftSymbol,rightSymbol,leftSeries,rightSeries,seconds,start,end,confirmedClosed } = v
  if (typeof leftToken !== 'string' || !uuid.test(leftToken) || typeof rightToken !== 'string' || !uuid.test(rightToken) || leftToken === rightToken ||
      !label(leftSymbol,128) || !label(rightSymbol,128) || leftSymbol.toUpperCase() === rightSymbol.toUpperCase() ||
      !label(leftSeries,240) || !label(rightSeries,240) || !integer(seconds,1,86399) || confirmedClosed !== true) return null
  if (start !== undefined || end !== undefined) {
    if (!timestamp(start,iso) || !timestamp(end,iso) || Date.parse(start) >= Date.parse(end) ||
        Date.parse(start) % (seconds*1000) || Date.parse(end) % (seconds*1000)) return null
  }
  const argv = ['--left-symbol='+leftSymbol,'--right-symbol='+rightSymbol,'--left-series='+leftSeries,
    '--right-series='+rightSeries,'--seconds='+seconds]
  if (start !== undefined) argv.push('--start='+start,'--end='+end)
  return {leftToken,rightToken,leftSymbol:leftSymbol.toUpperCase(),rightSymbol:rightSymbol.toUpperCase(),
    leftSeries,rightSeries,seconds,start,end,argv}
}
function project(raw: Row, p: NonNullable<ReturnType<typeof comparisonOptions>>): Analysis {
  const invalid = () => fail('invalid-output','The local comparison returned an invalid bounded result.')
  const {start,end_exclusive,mode,seconds} = raw
  if (seconds !== p.seconds || mode !== (p.start === undefined ? 'intersect_observed_extents':'explicit_window') ||
      !timestamp(start) || !timestamp(end_exclusive) || Date.parse(start) >= Date.parse(end_exclusive) ||
      Date.parse(start) % (p.seconds*1000) || Date.parse(end_exclusive) % (p.seconds*1000) ||
      (p.start !== undefined && (Date.parse(start) !== Date.parse(p.start as string) || Date.parse(end_exclusive) !== Date.parse(p.end as string)))) return invalid()
  const expected = (Date.parse(end_exclusive)-Date.parse(start))/(p.seconds*1000)
  const a = obj(raw.alignment), ret = obj(raw.returns), d = obj(raw.disagreement)
  if (!a || !ret || !d || !integer(expected,1) || a.expected_wall_clock_slots !== expected ||
      !integer(a.matched,0,countCap) || !integer(a.left_only,0,countCap) || !integer(a.right_only,0,countCap) ||
      !integer(a.neither,0,expected) || a.matched+a.left_only+a.right_only+a.neither !== expected) return invalid()
  if (a.matched ? (!timestamp(a.first_matched) || !timestamp(a.last_matched) ||
      Date.parse(a.first_matched) < Date.parse(start) || Date.parse(a.last_matched) >= Date.parse(end_exclusive) ||
      Date.parse(a.first_matched) > Date.parse(a.last_matched) || ((a.matched===1) !== (a.first_matched===a.last_matched))) :
      a.first_matched !== null || a.last_matched !== null) return invalid()
  const projectSide = (key: Role, symbol: string, series: string, observed: number) => {
    const v = obj(raw[key])
    if (!v || v.symbol !== symbol || v.series !== series || v.observed !== observed ||
        !integer(v.total_unique,1,countCap) || !integer(v.identical_duplicates,0,countCap-v.total_unique) ||
        !integer(v.outside_window,0,v.total_unique) || observed+v.outside_window !== v.total_unique ||
        v.missing_wall_clock_slots !== expected-observed || !timestamp(v.first) || !timestamp(v.last) ||
        Date.parse(v.first)>Date.parse(v.last)) return null
    return {symbol,series,observed, total_unique:v.total_unique, identical_duplicates:v.identical_duplicates,
      outside_window:v.outside_window, missing_wall_clock_slots:v.missing_wall_clock_slots, first:v.first,last:v.last}
  }
  const left=projectSide('left',p.leftSymbol,p.leftSeries,a.matched+a.left_only), right=projectSide('right',p.rightSymbol,p.rightSeries,a.matched+a.right_only)
  if (!left || !right || (mode==='intersect_observed_extents' &&
    (Date.parse(start)!==Math.max(Date.parse(left.first),Date.parse(right.first)) ||
     Date.parse(end_exclusive)!==Math.min(Date.parse(left.last),Date.parse(right.last))+p.seconds*1000))) return invalid()
  if (!integer(ret.eligible_adjacent_pairs,0,Math.max(0,a.matched-1)) || !integer(ret.sample_size,0,ret.eligible_adjacent_pairs) ||
      !integer(ret.skipped_nonpositive_pairs,0,ret.eligible_adjacent_pairs) ||
      ret.sample_size+ret.skipped_nonpositive_pairs !== ret.eligible_adjacent_pairs ||
      (ret.sample_size<2 ? ret.status!=='insufficient_pairs' || ret.pearson!==null :
        ret.status==='zero_variance' ? ret.pearson!==null :
          ret.status!=='defined' || typeof ret.pearson!=='number' || !Number.isFinite(ret.pearson) || Math.abs(ret.pearson)>1)) return invalid()
  const adjacent=ret.eligible_adjacent_pairs
  if (d.compared_adjacent_pairs!==adjacent || !integer(d.left_higher_high_only,0,adjacent) ||
      !integer(d.right_higher_high_only,0,adjacent) || !integer(d.left_lower_low_only,0,adjacent) ||
      !integer(d.right_lower_low_only,0,adjacent) || d.left_higher_high_only+d.right_higher_high_only>adjacent ||
      d.left_lower_low_only+d.right_lower_low_only>adjacent) return invalid()
  return {ok:true,result:{mode,start,end_exclusive,seconds,left,right,
    alignment:{expected_wall_clock_slots:expected,matched:a.matched,left_only:a.left_only,right_only:a.right_only,
      neither:a.neither,first_matched:a.first_matched,last_matched:a.last_matched},
    returns:{sample_size:ret.sample_size,pearson:ret.pearson,status:ret.status,eligible_adjacent_pairs:adjacent,
      skipped_nonpositive_pairs:ret.skipped_nonpositive_pairs},
    disagreement:{compared_adjacent_pairs:adjacent,left_higher_high_only:d.left_higher_high_only,right_higher_high_only:d.right_higher_high_only,
      left_lower_low_only:d.left_lower_low_only,right_lower_low_only:d.right_lower_low_only}}}
}
async function unchanged(g: FileGrant) {
  try { const s=await lstat(g.file,{bigint:true}); return s.isFile() && sameFile(s,g.identity) && await realpath(g.file)===g.file }
  catch { return false }
}
export function registerPonoCrossSeriesIpc(ipc: Pick<IpcMain,'handle'>, options: Options): () => void {
  const scopes = new Map<WebContents,Scope>()
  let generation=0
  let active: {owner:WebContents; controller?:AbortController} | undefined
  const permitted=(e:IpcMainInvokeEvent)=>options.isWindowTrusted(e)&&mainDocumentAllowed(e,options.expectedUrl)
  const denied=()=>fail('not-allowed','Use the main desktop Research workspace for local comparisons.')
  const busy=()=>fail('busy','Wait for the current comparison or file selection.')
  const expired=()=>fail('selection-expired','Select both comparison files again.')
  const changed=()=>fail('file-changed','A selected comparison file changed. Select both files again.')
  function release(owner:WebContents) {
    const s=scopes.get(owner)
    if (s) { owner.removeListener('destroyed',s.release); scopes.delete(owner) }
    if(active?.owner===owner) active.controller?.abort()
  }
  ipc.handle('hermes:pono-cross-series:pick',async(e,role)=>{
    if(!permitted(e)) return denied()
    if(role!=='left'&&role!=='right') return fail('invalid-options','Choose left or right price history.')
    if(active) return busy()
    const g=generation
    active={owner:e.sender}
    try {
      const selected=await options.pick(e,role)
      if(!selected) return fail('cancelled','No file selected.')
      if(!permitted(e)||g!==generation) return denied()
      const grant=await readSelection(selected,cap)
      if(!permitted(e)||g!==generation) return denied()
      if(!grant || (grant.format!=='csv'&&grant.format!=='parquet') || grant.identity.size<=0n)
        return fail('invalid-file','Choose a nonempty normalized CSV or Parquet no larger than 2 GiB.')
      let scope=scopes.get(e.sender)
      if(!scope) { scope={release:()=>release(e.sender)}; scopes.set(e.sender,scope); e.sender.once('destroyed',scope.release) }
      const selRole:Role=role
      const other=scope[selRole==='left'?'right':'left']
      if(other&&!distinct(other,grant)) return fail('invalid-file','Choose distinct physical files.')
      scope[selRole]=grant
      return {ok:true,selection:{token:grant.token,name:path.basename(grant.file).replace(/[\p{C}\p{Zl}\p{Zp}]/gu,' ').slice(0,180),format:grant.format}}
    } catch { return fail('invalid-file','The selected local comparison file could not be opened.') }
    finally { active=undefined }
  })
  ipc.handle('hermes:pono-cross-series:cancel',e=>{
    if(!permitted(e)||active?.owner!==e.sender||!active.controller) return false
    active.controller.abort(); return true
  })
  ipc.handle('hermes:pono-cross-series:run',async(e,raw):Promise<Analysis>=>{
    if(!permitted(e)) return denied()
    if(active) return busy()
    const p=comparisonOptions(raw)
    if(!p) return fail('invalid-options','Choose two distinct instruments, exact series labels, interval, and valid optional UTC window; confirm closed bars.')
    const scope=scopes.get(e.sender), left=scope?.left, right=scope?.right
    if(!left||!right||left.token!==p.leftToken||right.token!==p.rightToken||Math.min(left.expires,right.expires)<Date.now()) return expired()
    if(!distinct(left,right)) return fail('invalid-options','Choose distinct physical files.')
    const g=generation, controller=new AbortController()
    active={owner:e.sender,controller}
    const stop=()=>controller.abort()
    const valid=()=>!controller.signal.aborted&&g===generation&&permitted(e)&&scopes.get(e.sender)===scope
    e.sender.once('destroyed',stop)
    let scratch:string|undefined
    try {
      const runtime=await options.runtime()
      if(!valid()) return expired()
      if(!runtime||!path.isAbsolute(runtime.python)) return fail('runtime','Local Python is not configured for this build.')
      if(!(await unchanged(left))||!(await unchanged(right))) { release(e.sender); return changed() }
      if(!valid()) return expired()
      scratch=await mkdtemp(path.join(os.tmpdir(),'pono-cross-series-'))
      if(!valid()) return expired()
      const result=await runLocalJson({runtime,script:path.join(options.skillDir(),'scripts','compare_series.py'),trustedSiblingImport:true,
        args:[left.file,right.file,...p.argv,'--scratch-dir='+scratch],signal:controller.signal,ms:300_000,limit:32*1024,
        failure:stderr=>/pyarrow/i.test(stderr)?fail('parquet-runtime','Parquet needs PyArrow in the local Python runtime. CSV works without it.'):
          /no overlapping/i.test(stderr)?fail('no-overlap','The observed extents do not overlap. Select a specific common UTC window or different files.'):
          fail('comparison-failed','Verify instrument, closed bar-start offsets, interval, normalized OHLC and distinct source files (2 million rows each).')})
      if(g!==generation||!permitted(e)) return expired()
      if(!result.ok) return result
      if(!(await unchanged(left))||!(await unchanged(right))) { release(e.sender); return changed() }
      if(!valid()) return expired()
      return project(result.result,p)
    } catch { return fail('comparison-failed','The local comparison could not access the selected files or temporary storage.') }
    finally { e.sender.removeListener('destroyed',stop); if(scratch) await rm(scratch,{recursive:true,force:true,maxRetries:3,retryDelay:150}).catch(()=>undefined); active=undefined }
  })
  return ()=>{generation++; for(const owner of scopes.keys()) release(owner); active?.controller?.abort()}
}
