import { useEffect, useRef, useState, type FormEvent } from 'react'

type Role='left'|'right'
type Selection={token:string;name:string;format:'csv'|'parquet'}
type Failure={ok:false;error:{code:string;message:string}}
type Source={symbol:string;series:string;observed:number;total_unique:number;identical_duplicates:number;outside_window:number;missing_wall_clock_slots:number;first:string;last:string}
type Comparison={mode:string;start:string;end_exclusive:string;seconds:number;left:Source;right:Source;
  alignment:{expected_wall_clock_slots:number;matched:number;left_only:number;right_only:number;neither:number;first_matched:string|null;last_matched:string|null};
  returns:{sample_size:number;pearson:number|null;status:string;eligible_adjacent_pairs:number;skipped_nonpositive_pairs:number};
  disagreement:{compared_adjacent_pairs:number;left_higher_high_only:number;right_higher_high_only:number;left_lower_low_only:number;right_lower_low_only:number}}
type Bridge={
  ponoCrossSeriesPick?:(role:Role)=>Promise<{ok:true;selection:Selection}|Failure>
  ponoCrossSeriesRun?:(options:{leftToken:string;rightToken:string;leftSymbol:string;rightSymbol:string;leftSeries:string;rightSeries:string;
    seconds:number;start?:string;end?:string;confirmedClosed:boolean})=>Promise<{ok:true;result:Comparison}|Failure>
  ponoCrossSeriesCancel?:()=>Promise<boolean>
  onPonoCrossSeriesInvalidated?:(callback:()=>void)=>(()=>void)
}
const action='pono-workbench-action'
const sides:Role[]=['left','right']
const format=(n:number)=>n.toLocaleString('en-US')
const clock=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'short',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23',timeZoneName:'short'})
const date=(s:string|null)=>s?clock.format(new Date(s)):'None'
export function CrossSeriesPanel() {
  const bridge=window.hermesDesktop as (typeof window.hermesDesktop & Bridge)|undefined
  const [selected,setSelected]=useState<Partial<Record<Role,Selection>>>({})
  const [symbols,setSymbols]=useState({left:'',right:''})
  const [series,setSeries]=useState({left:'',right:''})
  const [seconds,setSeconds]=useState('300')
  const [start,setStart]=useState('')
  const [end,setEnd]=useState('')
  const [closed,setClosed]=useState(false)
  const [busy,setBusy]=useState<'pick'|'run'|null>(null)
  const [error,setError]=useState('')
  const [result,setResult]=useState<Comparison|null>(null)
  const current=useRef(0)
  useEffect(()=>{
    const off=bridge?.onPonoCrossSeriesInvalidated?.(()=>{
      current.current++;setSelected({});setBusy(null);setClosed(false);setResult(null);setError('Workspace changed. Select both files again.')
    })
    return ()=>{current.current++;off?.();void bridge?.ponoCrossSeriesCancel?.()}
  },[bridge])
  if(!bridge?.ponoCrossSeriesPick||!bridge.ponoCrossSeriesRun) return null
  const edited=()=>{setResult(null);setError('');setClosed(false)}
  const fail=(e:Failure['error'])=>{
    setError(e.message)
    if(['file-changed','selection-expired'].includes(e.code)) {setSelected({});setClosed(false)}
  }
  const pick=async(role:Role)=>{
    if(busy)return
    const id=++current.current;setBusy('pick');setError('')
    try {
      const r=await bridge.ponoCrossSeriesPick!(role)
      if(id!==current.current)return
      if(!r.ok){fail(r.error);return}
      setSelected(prev=>({...prev,[role]:r.selection}));setClosed(false);setResult(null)
    } catch {if(id===current.current)setError('The local file picker did not return.')}
    finally{if(id===current.current)setBusy(null)}
  }
  const run=async(e:FormEvent)=>{
    e.preventDefault()
    if(busy||!closed||!selected.left||!selected.right)return
    if(symbols.left.trim().toUpperCase()===symbols.right.trim().toUpperCase()){
      setError('Choose distinct exact instruments.');return
    }
    if(Boolean(start.trim())!==Boolean(end.trim())){setError('Enter both optional bounds or neither.');return}
    const id=++current.current;setBusy('run');setError('');setResult(null)
    try {
      const r=await bridge.ponoCrossSeriesRun!({leftToken:selected.left.token,rightToken:selected.right.token,
        leftSymbol:symbols.left.trim(),rightSymbol:symbols.right.trim(),leftSeries:series.left.trim(),rightSeries:series.right.trim(),
        seconds:Number(seconds),...(start.trim()?{start:start.trim(),end:end.trim()}:{}),confirmedClosed:closed})
      if(id!==current.current)return
      if(!r.ok)fail(r.error);else setResult(r.result)
    }catch{if(id===current.current)setError('The local comparison did not return.')}
    finally{if(id===current.current)setBusy(null)}
  }
  return <section className="pono-workbench-results" aria-label="Cross-series research">
    <h3>Compare two price series</h3>
    <p>Study related instruments, such as ES and NQ, on matching UTC bar starts. Local deterministic analysis of your own normalized files. No inferred symbols, adjustments, trading calendars, filling gaps, signals or model calls.</p>
    <form className="pono-workbench-form" onSubmit={e=>void run(e)}>
      {sides.map(role=><fieldset key={role} disabled={Boolean(busy)}>
        <legend>{role==='left'?'Left':'Right'} series</legend>
        <button type="button" className={action} onClick={()=>void pick(role)}>{role==='left'?'Left':'Right'} price file: {selected[role]?.name??'Choose'}</button>
        <label>{role==='left'?'Left':'Right'} instrument <input required maxLength={128} placeholder={role==='left'?'e.g. ES':'e.g. NQ'} value={symbols[role]} onChange={e=>{setSymbols(s=>({...s,[role]:e.target.value}));edited()}} /></label>
        <label>{role==='left'?'Left':'Right'} exact source / series <input required maxLength={240} placeholder="Source, contract/continuous, adjustment" value={series[role]} onChange={e=>{setSeries(s=>({...s,[role]:e.target.value}));edited()}} /></label>
      </fieldset>)}
      <label>Common native interval in seconds <input type="number" min={1} max={86399} step={1} required disabled={Boolean(busy)} value={seconds} onChange={e=>{setSeconds(e.target.value);edited()}} /></label>
      <label>Common window start (optional, inclusive) <input disabled={Boolean(busy)} value={start} placeholder="2026-03-09T09:30:00-04:00" onChange={e=>{setStart(e.target.value);edited()}} /></label>
      <label>Common window end (optional, exclusive) <input disabled={Boolean(busy)} value={end} placeholder="2026-03-09T16:00:00-04:00" onChange={e=>{setEnd(e.target.value);edited()}} /></label>
      <p>Leave both bounds blank to use the intersection of observed source extents. All timestamps and bounds need explicit offsets on the same UTC grid. No inferred market sessions.</p>
      <label><input type="checkbox" disabled={Boolean(busy)} checked={closed} onChange={e=>{setClosed(e.target.checked);setResult(null)}} /> I confirm the precise instruments/contract and adjustment labels, identical native interval, and offset-aware closed-bar starts in the two files.</label>
      <div className="pono-workbench-actions"><button className={action} disabled={Boolean(busy)||!selected.left||!selected.right||!closed}>Run local comparison</button>
        {busy==='run'&&<button type="button" className={action} onClick={()=>void bridge.ponoCrossSeriesCancel?.()}>Cancel comparison</button>}</div>
    </form>
    {busy==='run'&&<p role="status">Aligning selected files locally…</p>}
    {error&&<p role="alert">{error}</p>}
    {result&&<section aria-label="Cross-series comparison results" aria-live="polite">
      <h4>{result.left.symbol} / {result.right.symbol}</h4>
      <p>{date(result.start)} – {date(result.end_exclusive)} (end excluded) · {result.seconds}s · {result.mode==='explicit_window'?'Explicit window':'Intersection of observed extents'}</p>
      <dl className="pono-workbench-details">
        <dt>Wall-clock slots</dt><dd>{format(result.alignment.expected_wall_clock_slots)}</dd>
        <dt>Matched timestamps</dt><dd>{format(result.alignment.matched)}</dd>
        <dt>Left only / right only / neither</dt><dd>{format(result.alignment.left_only)} / {format(result.alignment.right_only)} / {format(result.alignment.neither)}</dd>
        <dt>First / last match (ET)</dt><dd>{date(result.alignment.first_matched)} / {date(result.alignment.last_matched)}</dd>
      </dl>
      <div className="pono-workbench-table-wrap"><table className="pono-workbench-table">
        <thead><tr><th>Source</th><th>Observed</th><th>Absent wall-clock slots</th><th>Outside window</th><th>Identical duplicates</th></tr></thead>
        <tbody>{sides.map(role=>{const source=result[role];return <tr key={role}>
          <td>{source.symbol} · {source.series}</td><td>{format(source.observed)}</td><td>{format(source.missing_wall_clock_slots)}</td>
          <td>{format(source.outside_window)}</td><td>{format(source.identical_duplicates)}</td>
        </tr>})}</tbody>
      </table></div>
      <h4>Paired close-to-close return correlation</h4>
      <dl className="pono-workbench-details">
        <dt>Pearson coefficient</dt><dd>{result.returns.pearson===null?(result.returns.status==='zero_variance'?'Undefined (zero variance)':'Undefined (fewer than two paired returns)'):String(result.returns.pearson)}</dd>
        <dt>Paired return sample size</dt><dd>{format(result.returns.sample_size)}</dd>
        <dt>Adjacent matched pairs</dt><dd>{format(result.returns.eligible_adjacent_pairs)}</dd>
        <dt>Nonpositive close pairs omitted</dt><dd>{format(result.returns.skipped_nonpositive_pairs)}</dd>
      </dl>
      <h4>Higher-high / lower-low disagreement (descriptive observations)</h4>
      <p>Against each instrument's own previous adjacent matched bar; {format(result.disagreement.compared_adjacent_pairs)} comparable pairs. No inference of sweeps or signals.</p>
      <div className="pono-workbench-table-wrap"><table className="pono-workbench-table"><thead><tr><th>Observation</th><th>{result.left.symbol} only</th><th>{result.right.symbol} only</th></tr></thead><tbody>
        <tr><td>Higher high</td><td>{format(result.disagreement.left_higher_high_only)}</td><td>{format(result.disagreement.right_higher_high_only)}</td></tr>
        <tr><td>Lower low</td><td>{format(result.disagreement.left_lower_low_only)}</td><td>{format(result.disagreement.right_lower_low_only)}</td></tr>
      </tbody></table></div>
      <p>Absent wall-clock slots may be scheduled breaks; source/roll/adjustment labels are user-declared. Returns never bridge gaps, never use observations before the window, and omit nonpositive closes. Correlation is not causation, a trade, or a strategy result.</p>
    </section>}
  </section>
}
