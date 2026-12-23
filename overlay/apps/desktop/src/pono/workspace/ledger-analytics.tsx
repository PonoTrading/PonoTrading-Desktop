import { useEffect, useRef, useState } from 'react'
import { JournalCalendar, sourceLabel } from './journal-calendar'

type Kind = 'journal' | 'expenses'
type Totals = { currency: string; label?: string; count: number; income: string; expenses: string; net: string }
type Trade = {
  currency: string; account: string; identity?: string; count: number; wins: number; losses: number; breakeven: number
  win_rate: string; gross_pnl: string; fees: string; net_pnl: string; gross_expectancy: string; net_expectancy: string
  profit_factor: string | null; max_drawdown: string | null; equity_point_count: number; equity: [string, string, string][]
}
type DateRange = { start?: string; end?: string }
type ReportRange = { start: string | null; end: string | null }
type Result = { mode: 'trade'; groups: Trade[] } |
  { mode: 'ledger'; totals: Totals[]; by_date: Totals[]; by_category: Totals[]; date_range?: ReportRange }
type Scope = { available: boolean; mode: 'local' | 'member'; generation: number }
type Bridge = {
  ponoStoreScope?: () => Promise<Scope>
  onPonoStoreScopeChanged?: (listener: () => void) => (() => void)
  ponoStoreAnalytics?: (args: { scopeGeneration: number; kind: Kind } & DateRange) =>
    Promise<{ ok: true; result: Result } | { ok: false; error: { message: string } }>
}
const action = 'pono-workbench-action'

function TotalsTable({ rows, name, totalLabel = 'All dates' }: { rows: Totals[]; name: string; totalLabel?: string }) {
  return <div className="pono-workbench-table-wrap"><table className="pono-workbench-table">
    <caption>{name}</caption>
    <thead><tr><th>Group</th><th>Currency</th><th>Records</th><th>Income</th><th>Expenses</th><th>Net</th></tr></thead>
    <tbody>{rows.map(row => <tr key={JSON.stringify([row.currency, row.label])}>
      <td>{row.label ?? totalLabel}</td><td>{row.currency}</td><td>{row.count}</td><td>{row.income}</td>
      <td>{row.expenses}</td><td>{row.net}</td>
    </tr>)}</tbody>
  </table></div>
}

export function LedgerAnalytics() {
  const bridge = window.hermesDesktop as (typeof window.hermesDesktop & Bridge) | undefined
  const [scope, setScope] = useState<Scope | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [group, setGroup] = useState(0)
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const epoch = useRef(0)
  useEffect(() => {
    let active = true
    const refresh = () => {
      const generation = ++epoch.current
      setResult(null); setGroup(0); setScope(null); setBusy(false); setMessage('')
      void bridge?.ponoStoreScope?.().then(next => {
        if (active && epoch.current === generation) setScope(next)
      }).catch(() => {
        if (active && epoch.current === generation) setMessage('Could not check the local workspace.')
      })
    }
    const off = bridge?.onPonoStoreScopeChanged?.(refresh)
    refresh()
    return () => { active = false; epoch.current++; off?.() }
  }, [bridge])
  const run = async (kind: Kind) => {
    if (!scope?.available || busy || !bridge?.ponoStoreAnalytics) return
    const generation = ++epoch.current
    setResult(null); setGroup(0); setBusy(true); setMessage('')
    try {
      const range = kind === 'expenses' ? { ...(start ? { start } : {}), ...(end ? { end } : {}) } : {}
      const response = await bridge.ponoStoreAnalytics({ kind, scopeGeneration: scope.generation, ...range })
      if (generation !== epoch.current) return
      if (response.ok) setResult(response.result)
      else setMessage(response.error.message)
    } catch {
      if (generation === epoch.current) setMessage('Could not finish the local report.')
    } finally {
      if (generation === epoch.current) setBusy(false)
    }
  }
  const trade = result?.mode === 'trade' ? result.groups[group] : null
  const range = result?.mode === 'ledger' ? result.date_range : undefined
  const coverage = !range ? 'All dates' : range.start && range.end ? `${range.start} through ${range.end}`
    : range.start ? `On or after ${range.start}` : `On or before ${range.end}`
  const reversed = Boolean(start && end && start > end)
  return <section className="pono-workbench-card" aria-label="Local journal and ledger analytics">
    <h3>Local analytics</h3>
    <p>Read-only reports from the selected local workspace. No model or upload. Past results do not predict future performance.</p>
    {!bridge?.ponoStoreAnalytics || !bridge.onPonoStoreScopeChanged || !bridge.ponoStoreScope
      ? <p>Open the PonoTrading desktop to run local analytics.</p>
      : <>
        <p>{scope?.available ? (scope.mode === 'local' ? 'Local profile workspace' : 'Verified Pono member workspace')
          : scope ? 'Workspace locked. Return to Journal & ledger to select another workspace.' : 'Checking local workspace…'}</p>
        <div className="pono-workbench-actions">
          <button type="button" className={action} disabled={busy || !scope?.available}
            onClick={() => { void run('journal') }}>Analyze closed trades</button>
        </div>
        <fieldset disabled={busy || !scope?.available}>
          <legend>Business ledger date range (optional)</legend>
          <label>Start date <input type="date" value={start} onChange={event => setStart(event.target.value)} /></label>
          <label>End date <input type="date" value={end} onChange={event => setEnd(event.target.value)} /></label>
          <p>Dates are inclusive. Leave both blank to try all dates. For large reports, choose a shorter range.</p>
          {reversed && <p role="alert">Start date must not be after end date.</p>}
          <button type="button" className={action} disabled={busy || !scope?.available || reversed}
            onClick={() => { void run('expenses') }}>Analyze business ledger</button>
        </fieldset>
      </>}
    {busy && <p role="status">Calculating from local records…</p>}
    {message && <p role="alert">{message}</p>}
    {result?.mode === 'trade' && (trade ? <>
      <h4>Closed trade report</h4>
      <p>Verified NinjaTrader source accounts and currencies are separate. Manual and other unverified rows are label groups, not proof of account identity.</p>
      <label>Account and currency <select value={group} onChange={event => setGroup(Number(event.target.value))}>
        {result.groups.map((row, index) => <option key={JSON.stringify([row.account, row.currency, row.identity])} value={index}>
          {row.account || 'Unassigned'} · {row.currency} · {sourceLabel(row.identity)}
        </option>)}
      </select></label>
      <dl>
        <dt>Trades</dt><dd>{trade.count} ({trade.wins} wins, {trade.losses} losses, {trade.breakeven} breakeven)</dd>
        <dt>Net win rate</dt><dd>{(Number(trade.win_rate) * 100).toFixed(2)}%</dd>
        <dt>Gross P/L / fees / net P/L</dt><dd>{trade.gross_pnl} / {trade.fees} / {trade.net_pnl} {trade.currency}</dd>
        <dt>Gross / net expectancy per trade</dt><dd>{trade.gross_expectancy} / {trade.net_expectancy} {trade.currency}</dd>
        <dt>Net profit factor</dt><dd>{trade.profit_factor ?? 'Undefined: no losing trades'}</dd>
        <dt>Maximum realized drawdown</dt><dd>{trade.identity === 'unknown'
          ? 'Not shown: source identity unknown' : `${trade.max_drawdown} ${trade.currency}`}</dd>
      </dl>
      <p>Equity is cumulative net P/L from zero, not an account balance. Trades closed at the same timestamp
        are grouped; the sequence within that timestamp is unknown. Drawdown uses realized P/L only. For local label groups, it describes that group, not necessarily one broker account.</p>
      {trade.identity !== 'unknown' && <details>
        <summary>UTC equity history ({trade.equity.length} shown of {trade.equity_point_count} points)</summary>
        <div className="pono-workbench-table-wrap"><table className="pono-workbench-table">
          <thead><tr><th>Close (UTC)</th><th>Net equity</th><th>Drawdown</th></tr></thead>
          <tbody>{trade.equity.map(([time, equity, drawdown]) => <tr key={time}>
            <td>{time}</td><td>{equity}</td><td>{drawdown}</td>
          </tr>)}</tbody>
        </table></div>
      </details>}
    </> : <p>No closed trades in this workspace.</p>)}
    {result?.mode === 'ledger' && <>
      <h4>Business ledger report</h4>
      <p>Report coverage: {coverage}. Currencies are not converted or combined. Trade P/L is separate.</p>
      {result.totals.length ? <>
      <TotalsTable name="Totals by currency" rows={result.totals} totalLabel={coverage} />
      <details><summary>By category</summary><TotalsTable name="Totals by category" rows={result.by_category} /></details>
      <details><summary>By date</summary><TotalsTable name="Totals by date" rows={result.by_date} /></details>
      </> : <p>No income or expenses in this date range.</p>}
    </>}
    {bridge?.ponoStoreAnalytics && <button type="button" className={action} aria-expanded={calendarOpen}
      onClick={() => setCalendarOpen(open => !open)}>{calendarOpen ? 'Hide Journal calendar' : 'Open Journal calendar'}</button>}
    {calendarOpen && <JournalCalendar />}
  </section>
}
