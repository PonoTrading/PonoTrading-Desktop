import { type FormEvent, useEffect, useRef, useState } from 'react'

type Basis = 'UTC' | 'ET'
type Scope = { available: boolean; generation: number }
type Totals = { count: number; gross: string; fees: string; net: string }
type Group = { account: string; currency: string; identity?: string; totals: Totals; days: (Totals & { day: string })[] }
type Month = { month: string; basis: Basis; groups: Group[] }
type Request = { month: string; basis: Basis } |
  { month: string; basis: Basis; day: string; account: string; currency: string; identity?: string; offset: number }
type Day = {
  day: string; account: string; currency: string; identity?: string; offset: number; has_more: boolean; totals: Totals
  trades: { timestamp: string; symbol: string; side: string; quantity: string; gross: string; fees: string; net: string; notes: string }[]
}
type CalendarBridge = {
  ponoStoreScope(): Promise<Scope>
  onPonoStoreScopeChanged(listener: () => void): () => void
  ponoStoreAnalytics(input: { scopeGeneration: number; kind: 'journal'; calendar: Request }): Promise<
    { ok: true; result: Month | Day } | { ok: false; error: { message: string } }
  >
}

export function sourceLabel(identity?: string) {
  if (identity === 'unknown') return 'NinjaTrader source unknown; label only'
  if (identity?.startsWith('nt8:')) return 'NinjaTrader: ' + identity.slice(4)
  return 'Local account label only'
}

function monthDays(month: string) {
  const [y, m] = month.split('-').map(Number)
  const length = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return Array.from({ length }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)
}

function currentEasternMonth() {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit' }).formatToParts(new Date())
  const part = (type: string) => parts.find(p => p.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}`
}

export function JournalCalendar() {
  const b = window.hermesDesktop as (typeof window.hermesDesktop & Partial<CalendarBridge>) | undefined
  const [scope, setScope] = useState<Scope | null>(null)
  const [month, setMonth] = useState(currentEasternMonth)
  const [basis, setBasis] = useState<Basis>('ET')
  const [view, setView] = useState<Month | null>(null)
  const [selected, setSelected] = useState(0)
  const [day, setDay] = useState<Day | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const epoch = useRef(0)

  useEffect(() => {
    const refresh = () => {
      const generation = ++epoch.current
      setScope(null); setView(null); setDay(null); setMessage(''); setBusy(false)
      void b?.ponoStoreScope?.().then(next => {
        if (generation === epoch.current) setScope(next)
      }).catch(() => { if (generation === epoch.current) setMessage('Could not check the local workspace.') })
    }
    const off = b?.onPonoStoreScopeChanged?.(refresh)
    refresh()
    return () => { epoch.current++; off?.() }
  }, [b])

  async function run(request: Request) {
    if (busy || !scope?.available || !b?.ponoStoreAnalytics) return
    const generation = ++epoch.current
    setMessage(''); setBusy(true); setDay(null)
    if (!('day' in request)) { setView(null); setSelected(0) }
    try {
      const result = await b.ponoStoreAnalytics({ kind: 'journal', scopeGeneration: scope.generation, calendar: request })
      if (generation !== epoch.current) return
      if (!result.ok) setMessage(result.error.message)
      else if ('groups' in result.result) setView(result.result)
      else setDay(result.result)
    } catch {
      if (generation === epoch.current) setMessage('Could not open the local Journal calendar.')
    } finally {
      if (generation === epoch.current) setBusy(false)
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    void run({ month, basis })
  }
  const group = view?.groups[selected]
  const cli = 'pono-workbench-action'
  const selectDay = (date: string, offset = 0) => {
    if (view && group) void run({
      month: view.month, basis: view.basis, day: date,
      account: group.account, currency: group.currency, ...(group.identity ? { identity: group.identity } : {}), offset
    })
  }

  if (!b?.ponoStoreAnalytics) return null
  return <section aria-label="Journal calendar">
    <h4>Journal calendar</h4>
    <p>Recorded closed trades by their calendar close date, not futures trading dates or sessions. Account labels and currencies are kept separate.</p>
    <form onSubmit={submit} className="pono-workbench-fields">
      <label>Review month <input type="month" min="1900-01" max="9998-12" required value={month}
        onChange={e => setMonth(e.target.value)} /></label>
      <label>Close date basis <select value={basis} onChange={e => setBasis(e.target.value === 'UTC' ? 'UTC' : 'ET')}>
        <option value="ET">Eastern Time (New York)</option><option value="UTC">UTC</option>
      </select></label>
      <button className={cli} type="submit" disabled={busy || !scope?.available}>Review month</button>
    </form>
    {busy && <p role="status">Reading recorded closes…</p>}
    {message && <p role="alert">{message}</p>}
    {view && <>
      <p>{view.month} · {view.basis === 'ET' ? 'Eastern Time close dates' : 'UTC close dates'}</p>
      {!group ? <p>No recorded closes in this month.</p> : <>
        <label>Review account and currency <select value={selected} disabled={busy} onChange={e => {
          setDay(null); setSelected(Number(e.target.value))
        }}>
          {view.groups.map((g, i) => <option key={JSON.stringify([g.account, g.currency, g.identity])} value={i}>
            {g.account || 'Unassigned'} · {g.currency} · {sourceLabel(g.identity)}
          </option>)}
        </select></label>
        <p>Month: {group.totals.count} closes · {group.totals.gross} gross · {group.totals.fees} fees · {group.totals.net} net {group.currency}</p>
        <div className="pono-workbench-table-wrap"><table className="pono-workbench-table">
          <caption>Recorded days for the selected account label and currency</caption>
          <thead><tr><th>Date</th><th>Closes</th><th>Gross</th><th>Fees</th><th>Net</th></tr></thead>
          <tbody>{monthDays(view.month).map(date => {
            const entry = group.days.find(x => x.day === date)
            return <tr key={date}><th scope="row">{entry ? <button type="button" className={cli}
              disabled={busy} onClick={() => selectDay(date)}>{date}</button> : date}</th>
              {entry ? <><td>{entry.count}</td><td>{entry.gross}</td><td>{entry.fees}</td><td>{entry.net}</td></>
                : <td colSpan={4}>No recorded closes</td>}</tr>
          })}</tbody>
        </table></div>
      </>}
    </>}
    {day && <section aria-label="Journal day details">
      <h5>{day.day} · {day.account || 'Unassigned'} · {day.currency} · {sourceLabel(day.identity)}</h5>
      <p>Day total: {day.totals.count} closes · {day.totals.gross} gross · {day.totals.fees} fees · {day.totals.net} net.</p>
      <p>Individual close times below are shown in UTC.</p>
      <div className="pono-workbench-table-wrap"><table className="pono-workbench-table">
        <thead><tr><th>Close (UTC)</th><th>Symbol</th><th>Side and size</th><th>Gross</th><th>Fees</th><th>Net</th><th>Journal notes</th></tr></thead>
        <tbody>{day.trades.map((trade, i) => <tr key={day.offset + i}><td>{trade.timestamp}</td><td>{trade.symbol}</td>
          <td>{trade.side} {trade.quantity}</td><td>{trade.gross}</td><td>{trade.fees}</td><td>{trade.net}</td><td>{trade.notes || '—'}</td>
        </tr>)}</tbody>
      </table></div>
      {day.offset > 0 && <button type="button" className={cli} disabled={busy}
        onClick={() => selectDay(day.day, Math.max(0, day.offset - 25))}>Previous closes</button>}
      {day.has_more && <button type="button" className={cli} disabled={busy}
        onClick={() => selectDay(day.day, day.offset + 25)}>More closes</button>}
    </section>}
  </section>
}
