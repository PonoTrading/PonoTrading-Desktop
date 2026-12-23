import {useEffect,useRef,useState} from 'react'
type Period='daily'|'weekly'|'monthly'
type Bar={session_date:string;open:number;high:number;low:number;close:number;volume:number|null}
type Manifest={symbol:string;source:string;period:Period;count:number;duplicates:number;first_date:string;last_date:string}
type Direction='forward'|'backward'
type Page={bars:Bar[];next_start_date:string|null;older_cursor:string|null;newer_cursor:string|null;start_date:string;end_date_inclusive:string;coverage:{observed_count:number;duplicates:number}}
type Failure={ok:false;error:{code:string;message:string}}
type Selection={token:string;name:string;format:string}
type Result<T>={ok:true;result:T}|Failure
type Bridge={ponoSessionDatePick?:()=>Promise<{ok:true;selection:Selection}|Failure>;ponoSessionDateBuild?:(x:{token:string;symbol:string;source:string;period:Period;confirmedClosed:boolean})=>Promise<Result<Manifest>>;
  ponoSessionDateQuery?:(x:{token:string;start:string;end:string;direction:Direction;cursor?:string})=>Promise<Result<Page>>;ponoSessionDateCancel?:()=>Promise<boolean>;ponoSessionDateRelease?:(t:string)=>Promise<boolean>;onPonoSessionDateInvalidated?:(cb:()=>void)=>(()=>void)}
const action='pono-workbench-action'
export function SessionDatePlot({bars}:{bars:Bar[]}){
  const [hover,setHover]=useState<number|null>(null)
  const [style,setStyle]=useState<'candles'|'ohlc'|'line'>('candles')
  if(!bars.length)return <p role="status">No observed session labels in this date range.</p>
  const lo=Math.min(...bars.map(b=>b.low)),hi=Math.max(...bars.map(b=>b.high))
  // Scale prices before subtraction to avoid overflow for finite extreme values.
  const scale=Math.max(Math.abs(lo),Math.abs(hi),Number.MIN_VALUE),low=lo/scale,high=hi/scale
  const pad=high===low?.01:(high-low)*.06,min=low-pad,max=high+pad
  const y=(p:number)=>18+((max-p/scale)/(max-min))*230
  const w=Math.max(760,bars.length*10),stride=(w-105)/bars.length,x=(i:number)=>15+(i+.5)*stride
  const volumeMax=Math.max(0,...bars.map(b=>b.volume??0)),width=Math.min(8,stride*.55)
  const selected=bars[Math.min(hover??bars.length-1,bars.length-1)]
  const ticks=[0,...bars.map((_,i)=>i).filter(i=>i>0&&i%Math.max(1,Math.ceil(bars.length/6))===0),bars.length-1]
  return <section className="pono-chart-panel" aria-label="Observed session date plot">
    <div className="pono-workbench-actions">{(['candles','ohlc','line'] as const).map(s=><button type="button" key={s} className={action} aria-pressed={s===style} onClick={()=>setStyle(s)}>{s==='candles'?'Candles':s==='ohlc'?'OHLC bars':'Close line'}</button>)}</div>
    <p>Equal spacing for observed labels, not elapsed time. Dates are displayed exactly as supplied.</p>
    <p className="pono-chart-readout" aria-live="polite">{selected.session_date} · O {selected.open} · H {selected.high} · L {selected.low} · C {selected.close} · V {selected.volume??'unknown'}</p>
    <div className="pono-chart-scroll"><svg viewBox={`0 0 ${w} 350`} role="img" aria-label="Date-labeled historical chart" style={{minWidth:w}}>
      {[0,1,2,3,4].map(i=>{const v=min+(max-min)*i/4;return <g key={i}><line className="pono-chart-grid" x1={12} x2={w-85} y1={18+((max-v)/(max-min))*230} y2={18+((max-v)/(max-min))*230}/><text x={w-81} y={22+((max-v)/(max-min))*230}>{Number.isFinite(v*scale)?(v*scale).toPrecision(7):''}</text></g>})}
      {style==='line'&&<polyline fill="none" stroke="#69c4e9" points={bars.map((b,i)=>x(i)+','+y(b.close)).join(' ')}/>}
      {bars.map((b,i)=>{const c=b.close>=b.open?'#55bda0':'#ec827b',cx=x(i),op=y(b.open),cl=y(b.close)
        return <g key={b.session_date} data-date={b.session_date}>
          {style!=='line'&&<><line stroke={c} x1={cx} x2={cx} y1={y(b.high)} y2={y(b.low)}/>
            {style==='candles'?<rect fill={c} x={cx-width/2} y={Math.min(op,cl)} width={width} height={Math.max(1,Math.abs(op-cl))}/>:<path stroke={c} fill="none" d={`M${cx-width/2} ${op}H${cx} M${cx} ${cl}H${cx+width/2}`}/>}</>}
          {b.volume!==null&&<rect fill={c} x={cx-width/2} y={306-(volumeMax?b.volume/volumeMax*45:0)} height={Math.max(1,volumeMax?b.volume/volumeMax*45:0)} width={width}/>}
          <rect x={cx-stride/2} y={12} width={stride} height={300} fill="transparent" onMouseEnter={()=>setHover(i)} onFocus={()=>setHover(i)} tabIndex={0} aria-label={b.session_date}/>
        </g>})}
      {[...new Set(ticks)].map(i=><text key={i} x={x(i)} y={334} textAnchor="middle">{bars[i].session_date}</text>)}
      <text x={16} y={262}>Volume (unknown omitted)</text>
    </svg></div>
  </section>
}
export function SessionDateChart(){
  const bridge=window.hermesDesktop as (typeof window.hermesDesktop&Bridge)|undefined
  const [selected,setSelected]=useState<Selection|null>(null),[symbol,setSymbol]=useState(''),[source,setSource]=useState(''),[period,setPeriod]=useState<Period|''>(''),[closed,setClosed]=useState(false)
  const [manifest,setManifest]=useState<Manifest|null>(null),[page,setPage]=useState<Page|null>(null),[start,setStart]=useState(''),[end,setEnd]=useState('')
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  const token=useRef<string|null>(null),epoch=useRef(0)
  useEffect(()=>{const off=bridge?.onPonoSessionDateInvalidated?.(()=>{epoch.current++;token.current=null;setSelected(null);setManifest(null);setPage(null);setClosed(false);setBusy(false);setError('Workspace changed. Select the file again.')})
    return()=>{epoch.current++;off?.();void bridge?.ponoSessionDateCancel?.();if(token.current)void bridge?.ponoSessionDateRelease?.(token.current)}},[bridge])
  if(!bridge?.ponoSessionDatePick||!bridge.ponoSessionDateBuild||!bridge.ponoSessionDateQuery)return <p>The date-only viewer requires the desktop file tool.</p>
  const fail=(e:Failure['error'])=>{setError(e.message);if(['file-changed','selection-expired'].includes(e.code)){setSelected(null);setManifest(null);setPage(null);token.current=null}}
  const pick=async()=>{if(busy)return;const id=++epoch.current;setBusy(true);setError('')
    try{const r=await bridge.ponoSessionDatePick!();if(id!==epoch.current){if(r.ok)void bridge.ponoSessionDateRelease?.(r.selection.token);return}
      if(!r.ok){if(r.error.code!=='cancelled')fail(r.error);return}token.current=r.selection.token;setSelected(r.selection);setManifest(null);setPage(null);setClosed(false)}
    catch{if(id===epoch.current)setError('The file picker did not return.')}finally{if(id===epoch.current)setBusy(false)}}
  const query=async(s:string,e:string,direction:Direction,cursor:string|undefined,id:number)=>{
    const r=await bridge.ponoSessionDateQuery!({token:token.current!,start:s,end:e,direction,...(cursor?{cursor}:{})})
    if(id!==epoch.current)return
    if(!r.ok){if(r.error.code!=='cancelled')fail(r.error);return}setPage(r.result)
  }
  const build=async()=>{if(busy||!selected||!closed||!period)return;const id=++epoch.current;setBusy(true);setError('');setManifest(null);setPage(null)
    try{const r=await bridge.ponoSessionDateBuild!({token:selected.token,symbol:symbol.trim(),source:source.trim(),period,confirmedClosed:closed})
      if(id!==epoch.current)return;if(!r.ok){fail(r.error);return}setManifest(r.result);setStart(r.result.first_date);setEnd(r.result.last_date);await query(r.result.first_date,r.result.last_date,'backward',undefined,id)}
    catch{if(id===epoch.current)setError('The local date index could not be opened.')}finally{if(id===epoch.current)setBusy(false)}}
  const load=async(s:string,e:string,direction:Direction,cursor?:string)=>{if(busy||!manifest||!token.current)return;const id=++epoch.current;setBusy(true);setError('')
    try{await query(s,e,direction,cursor,id)}catch{if(id===epoch.current)setError('The date range could not be opened.')}finally{if(id===epoch.current)setBusy(false)}}
  const edit=()=>{setClosed(false);setPage(null);setManifest(null)}
  return <section className="pono-workbench-card" aria-label="Date-only session chart">
    <h3>Daily, weekly and monthly charts</h3><p>Use normalized CSV or Parquet containing exact YYYY-MM-DD labels and native closed OHLC bars. No conversion, aggregation or exchange-calendar completeness is inferred.</p>
    <button type="button" className={action} disabled={busy} onClick={()=>void pick()}>Choose session-date file{selected?': '+selected.name:''}</button>
    <form className="pono-workbench-form" onSubmit={e=>{e.preventDefault();void build()}}>
      <label>Exact instrument <input required disabled={busy} value={symbol} maxLength={128} onChange={e=>{setSymbol(e.target.value);edit()}}/></label>
      <label>Exact source / series <input required disabled={busy} value={source} maxLength={240} onChange={e=>{setSource(e.target.value);edit()}}/></label>
      <label>Native period <select required disabled={busy} value={period} onChange={e=>{setPeriod(e.target.value as Period|'');edit()}}><option value="">Choose</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></label>
      <label><input type="checkbox" disabled={busy} checked={closed} onChange={e=>setClosed(e.target.checked)}/> I confirm exact source series, native period and closed session-date bars.</label>
      <button className={action} disabled={busy||!selected||!period||!closed}>Index and open dates</button>
    </form>
    {busy&&<><p role="status">Reading selected session dates locally…</p><button type="button" className={action} onClick={()=>void bridge.ponoSessionDateCancel?.()}>Cancel</button></>}
    {error&&<p role="alert">{error}</p>}
    {manifest&&<>
      <p>{manifest.symbol} · {manifest.period} · {manifest.source} · {manifest.count} observed labels · {manifest.duplicates} identical duplicates · {manifest.first_date} – {manifest.last_date}</p>
      <form className="pono-workbench-form" onSubmit={e=>{e.preventDefault();void load(start,end,'backward')}}>
        <label>Start date (inclusive) <input type="date" required value={start} onChange={e=>setStart(e.target.value)} disabled={busy}/></label>
        <label>End date (inclusive) <input type="date" required value={end} onChange={e=>setEnd(e.target.value)} disabled={busy}/></label>
        <button className={action} disabled={busy}>Load latest in date range</button>
      </form>
      {page&&<><p>{page.coverage.observed_count} observed dates on this page · {page.coverage.duplicates} identical duplicates. No expected or missing counts. {page.bars.length>0&&('Showing '+page.bars[0].session_date+' – '+page.bars.at(-1)!.session_date+'.')}</p>
        <SessionDatePlot key={page.start_date+':'+page.end_date_inclusive+':'+(page.bars[0]?.session_date??'empty')} bars={page.bars}/>
        <div className="pono-workbench-actions"><button type="button" className={action} disabled={busy||!page.older_cursor} onClick={()=>void load(page.start_date,page.end_date_inclusive,'backward',page.older_cursor!)}>Earlier dates</button>
        <button type="button" className={action} disabled={busy||!page.newer_cursor} onClick={()=>void load(page.start_date,page.end_date_inclusive,'forward',page.newer_cursor!)}>Later dates</button></div></>}
    </>}
  </section>
}
