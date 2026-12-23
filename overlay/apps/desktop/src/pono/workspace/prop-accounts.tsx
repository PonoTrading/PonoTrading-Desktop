import { type FormEvent, useEffect, useRef, useState } from 'react'

type Scalar = string | number | boolean | null
type Body = Record<string, Scalar>
type Template = { id: string; archived: boolean }
type Version = { template_id: string; version: number; body: Body }
type Account = { id: string; template_id: string; version: number; revision: number; body: Body }
type Observation = { id: string; account_id: string; body: Body }
type CashEntry = { id: string; revision: number; date: string; description: string; category: string; amount: string; currency: string }
type CashStatus = { event_id: string; offset: number; state: 'unlinked' | 'linked' | 'changed'; has_more: boolean;
  kind: 'income' | 'expense'; amount: string; currency: string; candidates: CashEntry[]; linked: CashEntry | null }
type Catalog = { templates: Template[]; versions: Version[]; accounts: Account[] }
type Scope = { available: boolean; mode: 'local' | 'member'; generation: number }
type Reply = { ok: true; result: Record<string, unknown> } | { ok: false; error: { message: string } }
type Bridge = {
  ponoStoreScope(): Promise<Scope>
  onPonoStoreScopeChanged(listener: () => void): () => void
  ponoPropAccounts(input: Record<string, unknown>): Promise<Reply>
}
const action = 'pono-workbench-action'
const empty: Catalog = { templates: [], versions: [], accounts: [] }
const now = () => new Date().toISOString()
const text = (value: Scalar | undefined) => value === null || value === undefined ? '' : String(value)
const value = (data: FormData, name: string) => String(data.get(name) ?? '').trim()
const optional = (data: FormData, name: string) => value(data, name) || null
const fields = [
  ['starting_balance','Starting balance'], ['drawdown_amount','Maximum drawdown'], ['drawdown_cap','Trailing floor cap (optional)'],
  ['daily_loss_limit','Daily loss limit (optional)'], ['profit_target','Base profit target (optional)'],
  ['payout_minimum','Minimum gross payout (optional)'], ['payout_split_percent','Trader payout split % (optional)'],
  ['setup_fee','Setup fee (optional)'], ['recurring_fee','Recurring fee (optional)'],
  ['consistency_percent','Consistency target % (optional)'], ['minimum_trading_days','Minimum trading days (optional)']
] as const

function bridge(): Bridge | null {
  const b = window.hermesDesktop as (typeof window.hermesDesktop & Partial<Bridge>) | undefined
  return b?.ponoPropAccounts && b.ponoStoreScope && b.onPonoStoreScopeChanged ? b as Bridge : null
}

function TemplateEditor({ initial, busy, cancel, save }: { initial: Body; busy: boolean; cancel(): void; save(body: Body): void }) {
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const d = new FormData(e.currentTarget)
    const body: Body = { ...initial, name: value(d,'name'), firm: value(d,'firm'), phase: value(d,'phase'),
      currency: value(d,'currency').toUpperCase(), drawdown_mode: value(d,'drawdown_mode'),
      breach_at_touch: d.has('breach_at_touch'), rules_notes: value(d,'rules_notes'), source_kind: 'user-defined' }
    for (const [key] of fields) body[key] = key === 'minimum_trading_days'
      ? (optional(d,key) === null ? null : Number(value(d,key))) : optional(d,key)
    save(body)
  }
  return <form aria-label="Account template" className="pono-workbench-store-form pono-workbench-form" onSubmit={submit}>
    <div className="pono-workbench-fields">
      <label>Template name<input name="name" required defaultValue={text(initial.name)} /></label>
      <label>Firm or personal plan<input name="firm" required defaultValue={text(initial.firm)} /></label>
      <label>Phase<select name="phase" defaultValue={text(initial.phase)}>
        <option value="evaluation">Evaluation</option><option value="sim-funded">Sim funded</option>
        <option value="live-funded">Live funded</option><option value="personal">Personal</option>
      </select></label>
      <label>Currency<input name="currency" required maxLength={3} defaultValue={text(initial.currency)} /></label>
      <label>Drawdown mode<select name="drawdown_mode" defaultValue={text(initial.drawdown_mode)}>
        <option value="static">Static</option><option value="eod-trailing">End-of-day trailing</option>
        <option value="intraday-trailing">Intraday trailing</option>
      </select></label>
      {fields.map(([key,label]) => <label key={key}>{label}<input name={key} inputMode="decimal"
        required={key==='starting_balance'||key==='drawdown_amount'} defaultValue={text(initial[key])} /></label>)}
      <label><input name="breach_at_touch" type="checkbox" defaultChecked={Boolean(initial.breach_at_touch)} /> Floor breach at touch (not just below)</label>
      <label>Other rules and fees<textarea name="rules_notes" defaultValue={text(initial.rules_notes)} /></label>
    </div>
    <p>Blank optional fields are unknown or not configured; confirm the actual plan terms. Editing makes a new user-defined version.</p>
    <button className={action} type="submit" disabled={busy}>Save template</button>{' '}
    <button className={action} type="button" onClick={cancel}>Cancel</button>
  </form>
}

function SaveAccount({ template, predecessors, busy, save }: { template: Version; predecessors: Account[]; busy: boolean; save(body: Body): void }) {
  return <form className="pono-workbench-store-form pono-workbench-form" aria-label="Open local account"
    onSubmit={e => { e.preventDefault(); const d = new FormData(e.currentTarget)
      save({ label: value(d,'label'), opened_at:value(d,'opened_at'), status:'active', predecessor:optional(d,'predecessor'),notes:value(d,'notes') })
    }}>
    <div className="pono-workbench-fields">
      <label>Account label<input name="label" placeholder="My evaluation 1" required /></label>
      <label>Opening timestamp (with offset)<input name="opened_at" required defaultValue={now()} /></label>
      <label>Passed predecessor (optional)<select name="predecessor"><option value="">None</option>{predecessors.map(a=> <option key={a.id} value={a.id}>{text(a.body.label)}</option>)}</select></label>
      <label>Notes<textarea name="notes" /></label>
    </div>
    <p>Records locally only. This does not purchase, open or change a firm account. Uses {text(template.body.name)} version {template.version}.</p>
    <button className={action} disabled={busy}>Record account</button>
  </form>
}

function EventEditor({ busy, save }: { busy: boolean; save(body: Body): void }) {
  const [kind,setKind] = useState('snapshot')
  return <form className="pono-workbench-store-form pono-workbench-form" aria-label="Record account event"
    onSubmit={e=> {e.preventDefault(); const d=new FormData(e.currentTarget)
      const b:Body={type:kind,timestamp:value(d,'timestamp'),notes:value(d,'notes')}
      if(kind==='snapshot') Object.assign(b,{balance:value(d,'balance'),eod:d.has('eod'),session_start_equity:optional(d,'session_start_equity')})
      else Object.assign(b,{amount:value(d,'amount'),...(kind==='payout'?{gross_amount:optional(d,'gross_amount')}:{})})
      save(b)
    }}>
    <div className="pono-workbench-fields">
      <label>Event<select value={kind} onChange={e=>setKind(e.target.value)}><option value="snapshot">Observed equity</option><option value="fee">Actual fee</option><option value="payout">Actual payout</option></select></label>
      <label>Timestamp (with offset)<input name="timestamp" required defaultValue={now()} /></label>
      {kind==='snapshot'? <>
        <label>Observed equity<input name="balance" inputMode="decimal" required /></label>
        <label><input name="eod" type="checkbox"/> End-of-day observation</label>
        <label>Session start equity (optional)<input name="session_start_equity" inputMode="decimal" /></label>
      </>: <>
        <label>Actual cash amount<input name="amount" inputMode="decimal" required /></label>
        {kind==='payout'&&<label>Gross requested amount (optional)<input name="gross_amount" inputMode="decimal" /></label>}
      </>}
      <label>Notes<textarea name="notes"/></label>
    </div>
    <button className={action} disabled={busy}>Record event</button>
  </form>
}

export function PropAccounts() {
  const b = bridge()
  const [scope,setScope] = useState<Scope|null>(null)
  const scopeRef = useRef<Scope|null>(null)
  const epoch=useRef(0)
  const [catalog,setCatalog]=useState<Catalog>(empty)
  const [examples,setExamples]=useState<Body[]>([])
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const [template,setTemplate]=useState<Version|null>(null)
  const [draft,setDraft]=useState<{ body:Body; previous?:Version }|null>(null)
  const [chosen,setChosen]=useState<Account|null>(null)
  const [risk,setRisk]=useState<Record<string,Scalar>|null>(null)
  const [events,setEvents]=useState<Observation[]>([])
  const [page,setPage]=useState(0)
  const [total,setTotal]=useState(0)
  const [cash,setCash]=useState<CashStatus|null>(null)
  const [restore,setRestore]=useState<Record<string,unknown>|null>(null)
  const [confirm,setConfirm]=useState<{ label:string; command:string; args:Record<string,unknown> }|null>(null)

  // Scope changes discard records, details, and drafts before any new data is loaded.
  useEffect(()=>{
    if(!b) return
    let mounted=true
    const reload=async()=>{
      const generation=++epoch.current
      scopeRef.current=null;setScope(null);setCatalog(empty);setChosen(null);setTemplate(null);setDraft(null)
      setRisk(null);setEvents([]);setTotal(0);setCash(null);setConfirm(null);setRestore(null);setMessage('');setBusy(true)
      try {
        const s=await b.ponoStoreScope()
        if(!mounted||epoch.current!==generation)return
        scopeRef.current=s;setScope(s)
        if(!s.available)return
        const get=async(command:string)=>b.ponoPropAccounts({command,scopeGeneration:s.generation})
        const list=await get('list')
        if(!mounted||epoch.current!==generation)return
        if(!list.ok){setMessage(list.error.message);return}
        setCatalog(list.result as unknown as Catalog)
        const presets=await get('examples')
        if(mounted&&epoch.current===generation&&presets.ok)setExamples(presets.result.examples as Body[])
      } catch { if(mounted&&epoch.current===generation)setMessage('Local account workspace unavailable.') }
      finally {if(mounted&&epoch.current===generation)setBusy(false)}
    }
    void reload()
    const off=b.onPonoStoreScopeChanged(()=>void reload())
    return ()=>{mounted=false;epoch.current++;off()}
  },[b])

  async function perform(command:string,args:Record<string,unknown>={},after?:(result:Record<string,unknown>)=>void,refresh=true) {
    const s=scopeRef.current
    if(!b||!s?.available||busy)return
    const token=epoch.current
    setBusy(true);setMessage('')
    const request=(cmd:string, data:Record<string,unknown>={})=>b.ponoPropAccounts({command:cmd,scopeGeneration:s.generation,...data})
    try {
      const r=await request(command,args)
      if(epoch.current!==token)return
      if(!r.ok){setMessage(r.error.message);return}
      after?.(r.result)
      if(refresh){
        const listed=await request('list')
        if(epoch.current!==token)return
        if(!listed.ok){setMessage(listed.error.message);return}
        const data=listed.result as unknown as Catalog
        setCatalog(data)
        if(chosen){
          const next=data.accounts.find(a=>a.id===chosen.id)
          setChosen(next??null)
          if(next){
            const r2=await request('risk',{id:next.id})
            if(epoch.current!==token)return
            setRisk(r2.ok?r2.result as Record<string,Scalar>:null)
            const entries=await request('events',{id:next.id,limit:25,offset:0})
            if(epoch.current!==token)return
            if(entries.ok){setEvents(entries.result.events as Observation[]);setPage(0);setTotal(Number(entries.result.total))}
          }else{setRisk(null);setEvents([]);setTotal(0)}
        }
        setMessage('Saved locally.')
      }
    }catch{if(epoch.current===token)setMessage('Local account action failed.')}
    finally{if(epoch.current===token)setBusy(false)}
  }

  async function showAccount(account:Account,offset=0) {
    const s=scopeRef.current
    if(!b||!s?.available||busy)return
    setChosen(account);setCash(null);setConfirm(null);setRisk(null);setEvents([]);setMessage('');setBusy(true)
    const token=epoch.current
    try {
      const r=await b.ponoPropAccounts({command:'risk',id:account.id,scopeGeneration:s.generation})
      if(epoch.current!==token)return
      if(r.ok)setRisk(r.result as Record<string,Scalar>);else setMessage(r.error.message)
      const e=await b.ponoPropAccounts({command:'events',id:account.id,limit:25,offset,scopeGeneration:s.generation})
      if(epoch.current!==token)return
      if(e.ok){setEvents(e.result.events as Observation[]);setPage(offset);setTotal(Number(e.result.total))}
      else setMessage(e.error.message)
    }catch{if(epoch.current===token)setMessage('Could not open account observations.')}
    finally{if(epoch.current===token)setBusy(false)}
  }

  function inspectCash(id:string, offset=0) {
    setCash(null)
    void perform('cash-status',{id,offset},result=>setCash(result as unknown as CashStatus),false)
  }

  if(!b)return <section className="pono-workbench-card"><h3>Prop accounts</h3><p>Open the PonoTrading desktop to manage local templates and accounts.</p></section>
  const latest=(id:string)=>catalog.versions.filter(v=>v.template_id===id).sort((a,z)=>z.version-a.version)[0]
  const pinned=chosen&&catalog.versions.find(v=>v.template_id===chosen.template_id&&v.version===chosen.version)
  return <section className="pono-workbench-card" aria-label="Prop accounts">
    <h3>Prop accounts &amp; templates</h3>
    <p>Manage plan rules, phases, observed drawdown, payouts and fees on this computer. No broker connections or automatic trading. {scope?('Workspace: '+(scope.mode==='local'?'Local profile':'Verified Pono member')):'Loading workspace…'}</p>
    {message&&<p role="status">{message}</p>}
    {scope&&!scope.available?<p>The selected workspace is locked. Return to Journal &amp; ledger to change its scope.</p>:<>
      <h4>Reusable templates</h4>
      <p>Presets are examples or dated reference snapshots, not live eligibility checks. Confirm actual plan rules before use.</p>
      {examples.map((x,i)=><div key={i}>
        <strong>{text(x.name)}</strong> {x.source_checked&&<small>First-party rules checked {text(x.source_checked)}</small>}
        {' '}<button className={action} disabled={busy||!scope?.available} onClick={()=>void perform('create-template',{record:x})}>Add preset</button>
        {' '}<button className={action} disabled={busy||!scope?.available} onClick={()=>setDraft({body:{...x,name:'My '+text(x.name)}})}>Customize</button>
        {!!x.official_source&&<p>{text(x.official_source).split('\n').map(url=><span key={url}><small>{url}</small>{' '}</span>)}</p>}
      </div>)}
      {draft&&<TemplateEditor key={draft.previous?.template_id??text(draft.body.name)} initial={draft.body} busy={busy}
        cancel={()=>setDraft(null)} save={record=>void perform(draft.previous?'revise-template':'create-template',
          {record,...(draft.previous?{id:draft.previous.template_id,version:draft.previous.version}:{})},()=>setDraft(null))}/>}
      <h4>My templates</h4>
      {!catalog.templates.length&&<p>No saved templates. Add or customize a preset above.</p>}
      {catalog.templates.map(t=>{const v=latest(t.id);return v&&<div key={t.id}>
        <strong>{text(v.body.name)}</strong> · v{v.version} · {text(v.body.phase)} {t.archived?'(archived)':''}
        {!t.archived&&<>
          {' '}<button className={action} disabled={busy} onClick={()=>setTemplate(v)}>Open account from template</button>
          {' '}<button className={action} disabled={busy} onClick={()=>setDraft({body:v.body,previous:v})}>Edit template</button>
          {' '}<button className={action} disabled={busy} onClick={()=>setConfirm({label:'Archive template? Existing accounts retain their version.',command:'archive-template',args:{id:t.id,version:v.version}})}>Archive</button>
        </>}
        <p>{text(v.body.drawdown_mode)} · {text(v.body.drawdown_amount)} {text(v.body.currency)} drawdown · {text(v.body.rules_notes)}</p>
      </div>})}
      {template&&<SaveAccount key={template.template_id} template={template} predecessors={catalog.accounts.filter(a=>a.body.status==='passed')} busy={busy}
        save={record=>void perform('create-account',{id:template.template_id,version:template.version,record},()=>setTemplate(null))}/>}
      <h4>Recorded accounts</h4>
      {catalog.accounts.length===0&&<p>No accounts recorded yet.</p>}
      {catalog.accounts.map(account=><button key={account.id} className={action} disabled={busy} type="button" onClick={()=>void showAccount(account)}>
        {text(account.body.label)} · {text(account.body.status)}</button>)}
      {chosen&&<>
        <h4>{text(chosen.body.label)}</h4>
        <p>{pinned?text(pinned.body.name)+' · template version '+pinned.version:'Template unavailable'} · {text(chosen.body.status)}</p>
        {risk&&<div className="pono-workbench-fields">
          <p>Last recorded equity: {text(risk.last_observed_equity)||'Not recorded'} {text(risk.currency)}</p>
          <p>Observed drawdown floor: {text(risk.observed_floor)}</p>
          <p>Observed room to floor: {text(risk.observed_drawdown_room)||'Unknown'}</p>
          <p>Observed floor breach: {risk.observed_drawdown_breach===null?'Unknown':risk.observed_drawdown_breach?'Observed':'Not observed'}</p>
          <p>Daily room: {text(risk.observed_daily_loss_room)||'Unknown'}</p>
          <p>Base target remaining: {text(risk.base_profit_target_remaining)||'Unknown'}</p>
          <p>Actual fees: {text(risk.total_actual_fees)} · payouts: {text(risk.total_actual_payouts)} · net cash {text(risk.net_cash)}</p>
          <p>Coverage: recorded observations only. Missing observations, unrealized equity, consistency and other plan rules can affect outcomes. Not a pass, payout or funding decision.</p>
        </div>}
        {chosen.body.status==='active'&&<form aria-label="Record lifecycle" onSubmit={e=>{e.preventDefault(); const d=new FormData(e.currentTarget); const status=value(d,'status')
          setConfirm({label:'Record '+status+' locally? Terminal stages cannot be reopened.',command:'update-account',args:{id:chosen.id,revision:chosen.revision,record:{...chosen.body,status,closed_at:value(d,'closed_at')}}})
        }}><label>Status<select name="status"><option value="passed">Passed</option><option value="failed">Failed</option><option value="closed">Closed</option></select></label>
          <label>Closing timestamp<input name="closed_at" required defaultValue={now()}/></label>
          <button className={action} disabled={busy}>Record lifecycle</button>
        </form>}
        <EventEditor key={chosen.id} busy={busy} save={record=>void perform('add-event',{id:chosen.id,record})}/>
        <h4>Observation and cash history</h4>
        {events.map(e=><div key={e.id}>{text(e.body.timestamp)} · {text(e.body.type)} · {text(e.body.balance??e.body.amount)}
          {(e.body.type==='fee'||e.body.type==='payout')&&<> {' '}
            <button className={action} disabled={busy||!!confirm} onClick={()=>inspectCash(e.id)}>Match with Business Ledger</button></>}
          {' '}<button className={action} disabled={busy} onClick={()=>setConfirm({label:'Remove this local observation or cash event? A linked ledger record will be kept.',command:'delete-event',args:{id:e.id}})}>Remove</button>
        </div>)}
        {cash&&<section aria-label="Match recorded cash">
          <h5>Match recorded cash · {cash.amount} {cash.currency}</h5>
          <p>Choose the existing {cash.kind} entry that records this same cash movement. No cash will be added or changed.</p>
          {cash.linked ? <>
            <p>{cash.state==='changed'?'Not reconciled: linked entry changed':'Matched ledger entry'}:
              {' '}{cash.linked.date} · {cash.linked.description} · {cash.linked.amount} {cash.linked.currency}</p>
            <button className={action} disabled={busy||!!confirm} onClick={()=>setConfirm({
              label:'Remove the link and keep both local records?',command:'unlink-cash',
              args:{id:cash.event_id,'entry-id':cash.linked?.id}
            })}>Unlink ledger entry</button>
          </> : <>
            {cash.candidates.length===0&&<p>No available matching entries on this page. If this cash movement has not been recorded,
              add it in Business Ledger first, then return here to match it.</p>}
            <ul>{cash.candidates.map(row=><li key={row.id}>{row.date} · {row.description} · {row.category} · {row.amount} {row.currency}
              {' '}<button className={action} disabled={busy||!!confirm} onClick={()=>setConfirm({
                label:`Link this recorded movement to ${row.description} on ${row.date}? The amounts will not change.`,
                command:'link-cash',args:{id:cash.event_id,'entry-id':row.id,revision:row.revision}
              })}>Link this entry</button></li>)}</ul>
            {cash.offset>0&&<button className={action} disabled={busy||!!confirm}
              onClick={()=>inspectCash(cash.event_id,Math.max(0,cash.offset-25))}>Previous ledger matches</button>}
            {cash.has_more&&<button className={action} disabled={busy||!!confirm}
              onClick={()=>inspectCash(cash.event_id,cash.offset+25)}>More ledger matches</button>}
          </>}
          {' '}<button className={action} disabled={busy||!!confirm} onClick={()=>setCash(null)}>Close cash match</button>
        </section>}
        {page>0&&<button className={action} disabled={busy} onClick={()=>void showAccount(chosen,Math.max(0,page-25))}>Previous</button>}
        {page+25<total&&<button className={action} disabled={busy} onClick={()=>void showAccount(chosen,page+25)}>Next</button>}
      </>}
      {confirm&&<div role="alert"><p>{confirm.label}</p><button className={action} disabled={busy} onClick={()=>void perform(confirm.command,confirm.args,()=>{setCash(null);setConfirm(null)})}>Confirm local change</button>
        {' '}<button className={action} onClick={()=>setConfirm(null)}>Cancel</button></div>}
      <h4>Portable backup</h4>
      <p>Account templates and observations can be exported as a separate JSON file; restoring requires an empty prop account collection or an identical archive. Journal trades and expenses are separate.</p>
      <button className={action} disabled={busy||!scope?.available} onClick={()=>void perform('export',{},result=>{
        const url=URL.createObjectURL(new Blob([JSON.stringify(result)],{type:'application/json'}))
        const a=document.createElement('a');a.href=url;a.download='fundedflow-prop-accounts.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
      },false)}>Download local backup</button>
      <label>Select local backup<input type="file" accept=".json,application/json" disabled={busy||!scope?.available} onChange={async e=>{
        const file=e.target.files?.[0];setRestore(null);if(!file)return
        const token=epoch.current
        try{if(file.size>8*1024*1024)throw Error();const raw=JSON.parse(await file.text())
          if(epoch.current!==token)return
          if(!raw||typeof raw!=='object'||raw.format!=='pono-prop-accounts-v1')throw Error()
          setRestore(raw)
        }catch{if(epoch.current===token)setMessage('Choose a valid prop account backup up to 8 MiB.')}
      }}/></label>
      {restore&&<button className={action} disabled={busy} onClick={()=>setConfirm({label:'Restore this local backup? A non-empty differing collection will be rejected.',command:'import',args:{record:restore}})}>Review restore</button>}
    </>}
  </section>
}
