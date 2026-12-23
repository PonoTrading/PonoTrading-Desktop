import { useEffect, useRef, useState, type FormEvent } from 'react'

import { writeClipboardText } from '@/lib/clipboard'

type Role = 'bars' | 'schedule' | 'openings'
type Selection = { token: string; name: string; format: string }
type Failure = { ok: false; error: { code: string; message: string } }
type Occurrence = { bars: number; first_bar_start: string | null }
type Reference = { status: string; reference_session: string | null; levels: Record<string, number> | null;
  events: Record<string, Record<string, Occurrence>> | null }
type Study = {
  symbol: string; seconds: number; offset: number; next_offset: number | null
  sessions: { session: string; coverage: string; observed_count: number; expected_count: number; missing_count: number;
    observed: Record<string, number | string | null>; references: Record<string, Reference> }[]
  summary: { sessions: number; complete: number; incomplete: number;
    references: Record<string, { eligible_sessions: number; levels: Record<string, Record<string, { sessions: number; bars: number }>> }> }
}
type Bridge = {
  ponoSessionStudyPick?: (role: Role) => Promise<{ ok: true; selection: Selection } | Failure>
  ponoMarketStructureRun?: (options: { barsToken: string; scheduleToken: string; openingsToken: string;
    symbol: string; seconds: number; timezone: 'America/New_York' | 'UTC'; projections: number[]; offset: number }) =>
    Promise<{ ok: true; result: Study } | Failure>
  ponoSessionStudyCancel?: () => Promise<boolean>
  onPonoSessionStudyInvalidated?: (callback: () => void) => (() => void)
}
const roles: Role[] = ['bars','schedule','openings']
const roleLabels = { bars: 'Normalized price file', schedule: 'Session schedule CSV', openings: 'Confirmed weekly first sessions CSV' }
const referenceLabels: Record<string,string> = {
  prior_supplied_session: 'Previous supplied session', current_week_opening: 'Current week opening/dealing range',
  prior_week_opening: 'Previous week opening/dealing range'
}
const describe = (status: string) => status.replaceAll('_',' ')
const et = new Intl.DateTimeFormat(undefined, { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' })

export function MarketStructurePanel() {
  const bridge = window.hermesDesktop as (typeof window.hermesDesktop & Bridge) | undefined
  const [selected, setSelected] = useState<Partial<Record<Role, Selection>>>({})
  const [symbol, setSymbol] = useState('')
  const [seconds, setSeconds] = useState('300')
  const [timezone, setTimezone] = useState<'America/New_York' | 'UTC'>('America/New_York')
  const [bands, setBands] = useState('0.5, 1')
  const [result, setResult] = useState<Study | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copyNotice, setCopyNotice] = useState('')
  const current = useRef(0)
  useEffect(() => {
    const off = bridge?.onPonoSessionStudyInvalidated?.(() => {
      current.current++; setSelected({}); setResult(null); setBusy(false)
      setError('Workspace changed. Choose all three files again.')
    })
    return () => { current.current++; off?.() }
  }, [bridge])
  if (!bridge?.ponoSessionStudyPick || !bridge.ponoMarketStructureRun) return null

  const fail = (e: Failure['error']) => {
    setError(e.message)
    if (['file-changed', 'selection-expired'].includes(e.code)) setSelected({})
  }
  const pick = async (role: Role) => {
    if (busy) return
    const token = ++current.current
    setBusy(true); setError('')
    try {
      const r = await bridge.ponoSessionStudyPick!(role)
      if (current.current !== token) return
      if (!r.ok) { fail(r.error); return }
      setSelected(prev => ({ ...prev, [role]: r.selection })); setResult(null)
    } catch { if (current.current === token) setError('The local file picker did not return.') }
    finally { if (current.current === token) setBusy(false) }
  }
  const run = async (offset: number) => {
    if (busy || !selected.bars || !selected.schedule || !selected.openings) return
    const projections = bands.trim() ? bands.split(',').map(v => Number(v.trim())) : []
    if (projections.length > 8 || new Set(projections).size !== projections.length ||
        projections.some(v => !Number.isFinite(v) || v < 0.01 || v > 10 || Math.round(v * 100) / 100 !== v)) {
      setError('Enter up to eight distinct range multiples from 0.01 to 10 (two decimal places).'); return
    }
    const token = ++current.current
    setBusy(true); setError(''); setResult(null)
    try {
      const r = await bridge.ponoMarketStructureRun!({
        barsToken: selected.bars.token, scheduleToken: selected.schedule.token, openingsToken: selected.openings.token,
        symbol: symbol.trim(), seconds: Number(seconds), timezone, projections, offset
      })
      if (current.current !== token) return
      if (!r.ok) fail(r.error)
      else setResult(r.result)
    } catch { if (current.current === token) setError('The local study did not return.') }
    finally { if (current.current === token) setBusy(false) }
  }
  const action = 'pono-workbench-action'
  return <section className="pono-workbench-results" aria-label="Market structure research">
    <h3>Market Structure Study</h3>
    <p>Local deterministic prior-session and weekly opening/dealing range analysis. Supply the exact session windows and explicitly confirm each first trading session. No inferred holidays or strategy results.</p>
    <details><summary>Required file formats</summary>
      <p>Normalized price data: UTC-offset bar-start timestamps, exact series OHLC and closed bars only.</p>
      <p>Schedule header: session,start,end (optional exclusions). Weekly openings header: session. List only confirmed first trading-session labels of each week.</p>
      <p>Projection 0.5 means 50% of the first-session range beyond its high and low.</p>
    </details>
    <form className="pono-workbench-form" onSubmit={(e: FormEvent) => { e.preventDefault(); void run(0) }}>
      <div className="pono-workbench-actions">{roles.map(role => <button key={role} type="button" disabled={busy}
        className={action} onClick={() => void pick(role)}>{roleLabels[role]}: {selected[role]?.name ?? 'Choose'}</button>)}</div>
      <label>Instrument <input required value={symbol} onChange={e => { setSymbol(e.target.value); setResult(null) }} /></label>
      <label>Native interval (seconds) <input type="number" min={1} max={86399} required value={seconds} onChange={e => {setSeconds(e.target.value); setResult(null)}} /></label>
      <label>Schedule timezone <select value={timezone} onChange={e => {setTimezone(e.target.value as typeof timezone); setResult(null)}}>
        <option>America/New_York</option><option>UTC</option></select></label>
      <label>Projection multiples <input value={bands} onChange={e => {setBands(e.target.value); setResult(null)}} /></label>
      <button className={action} disabled={busy || roles.some(r => !selected[r])}>Run local structure study</button>
      {busy && <button type="button" className={action} onClick={() => void bridge.ponoSessionStudyCancel?.()}>Cancel local study</button>}
    </form>
    {busy && <p role="status">Reading selected files locally…</p>}
    {error && <p role="alert">{error}</p>}
    {result && <>
      <p><strong>{result.symbol}</strong> · {result.seconds}s · {result.summary.complete}/{result.summary.sessions} complete sessions</p>
      {Object.entries(result.summary.references).map(([name, ref]) => <details key={name}>
        <summary>{referenceLabels[name]} — {ref.eligible_sessions} eligible sessions</summary>
        <div className="pono-workbench-table-wrap"><table className="pono-workbench-table"><thead><tr><th>Level</th><th>Span sessions / bars</th><th>Strict straddle sessions / bars</th>
          <th>Upper excursion close below</th><th>Lower excursion close above</th></tr></thead>
          <tbody>{Object.entries(ref.levels).map(([level, events]) => <tr key={level}><td>{describe(level)}</td>
            {['range_spans','strict_straddles','upper_excursion_close_below','lower_excursion_close_above'].map(e =>
              <td key={e}>{events[e].sessions} / {events[e].bars}</td>)}</tr>)}</tbody></table></div>
      </details>)}
      {result.sessions.map(row => <details key={row.session}>
        <summary>{row.session} — {row.coverage} ({row.observed_count}/{row.expected_count})</summary>
        {Object.entries(row.references).map(([name, ref]) => <div key={name}>
          <h4>{referenceLabels[name]} · {describe(ref.status)} {ref.reference_session ?? ''}</h4>
          {ref.status === 'eligible' && ref.levels && ref.reference_session && <button type="button" className={action} onClick={async () => {
            try {
              await writeClipboardText(JSON.stringify({symbol: result.symbol, chartSource: '', referenceSource: selected.bars?.name ?? '',
                series: '', referenceSession: ref.reference_session + ' · ' + timezone + ' · ' + referenceLabels[name], studySession: row.session + ' · ' + timezone,
                levels: Object.entries(ref.levels!).map(([label,price]) => ({label:describe(label),price}))}, null, 2))
              setCopyNotice('Level set copied. In Price History, paste it and fill in the chart source and exact series before applying.')
            } catch { setCopyNotice('Clipboard unavailable.') }
          }}>Copy reference level set</button>}
          {ref.levels && <div className="pono-workbench-table-wrap"><table className="pono-workbench-table"><thead><tr><th>Level</th><th>Price</th><th>Span / strict straddle bars</th>
            <th>Upper / lower excursion bars</th><th>First span ET (bar start)</th></tr></thead>
            <tbody>{Object.entries(ref.levels).map(([level, price]) => {
              const events = ref.events?.[level]
              return <tr key={level}><td>{describe(level)}</td><td>{price}</td>
                <td>{events ? events.range_spans.bars + ' / ' + events.strict_straddles.bars : 'Unavailable'}</td>
                <td>{events ? events.upper_excursion_close_below.bars + ' / ' + events.lower_excursion_close_above.bars : 'Unavailable'}</td>
                <td>{events?.range_spans.first_bar_start ? et.format(new Date(events.range_spans.first_bar_start)) : events ? 'None' : 'Unavailable'}</td></tr>
            })}</tbody></table></div>}
        </div>)}
      </details>)}
      <p role="status">{copyNotice}</p>
      <p>Bar conditions do not establish intrabar order, traded prices, fills or actual liquidity sweeps. Incomplete comparisons are unavailable, not zero.</p>
      <div className="pono-workbench-actions">
        <button className={action} disabled={busy || result.offset === 0} onClick={() => void run(Math.max(0,result.offset-10))}>Previous page</button>
        <button className={action} disabled={busy || result.next_offset === null} onClick={() => void run(result.next_offset!)}>Next page</button>
      </div>
    </>}
  </section>
}
