import { type FormEvent, useEffect, useId, useRef, useState } from 'react'

type FileRole = 'bars' | 'schedule'
type Failure = { ok: false; error: { code: string; message: string } }
type Selection = { token: string; name: string; format: 'csv' | 'parquet' }
type Pick = { ok: true; selection: Selection } | Failure
type Row = {
  session: string
  coverage: 'complete' | 'incomplete'
  missing_count: number
  observed: { range_points: number | null }
  comparison: {
    status: string
    gap_points: number | null
    first_gap_close_level_span: string | null
    first_bar_spanning_levels: { previous_midpoint: string | null } | null
  }
  realized_volatility: { realized_unannualized: number | null }
}
type Study = {
  sessions: Row[]
  offset: number
  next_offset: number | null
  summary: { sessions: number; complete: number; incomplete: number; compared: number }
}
type Bridge = {
  ponoSessionStudyPick?: (role: FileRole) => Promise<Pick>
  ponoSessionStudyExample?: () => Promise<{ ok: true; bars: Selection; schedule: Selection } | Failure>
  ponoSessionStudyRun?: (options: {
    barsToken: string; scheduleToken: string; symbol: string; seconds: number
    offset: number; timezone: 'America/New_York' | 'UTC' | null
  }) => Promise<{ ok: true; result: Study } | Failure>
  ponoSessionStudyCancel?: () => Promise<boolean>
  onPonoSessionStudyInvalidated?: (callback: () => void) => (() => void)
}

const localResult = 'pono-workbench-results'
const action = 'pono-workbench-action'
const known = (value: number | null) => value === null ? 'Unavailable' : String(value)
const et = new Intl.DateTimeFormat(undefined, { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short' })
const timeLabel = (value: string | null, verified: boolean) => value ? et.format(new Date(value)) : verified ? 'No span' : 'Unavailable'

export function SessionStudyPanel() {
  const bridge = window.hermesDesktop as (typeof window.hermesDesktop & Bridge) | undefined
  const id = useId()
  const current = useRef(0)
  const [sample, setSample] = useState(false)
  const [bars, setBars] = useState<Selection | null>(null)
  const [schedule, setSchedule] = useState<Selection | null>(null)
  const [symbol, setSymbol] = useState('')
  const [seconds, setSeconds] = useState('60')
  const [timezone, setZone] = useState<'America/New_York' | 'UTC' | null>(null)
  const [report, setReport] = useState<Study | null>(null)
  const [busy, setBusy] = useState<'pick' | 'run' | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    const cleanup = bridge?.onPonoSessionStudyInvalidated?.(() => {
      current.current++
      setBars(null)
      setSchedule(null)
      setSample(false)
      setReport(null)
      setBusy(null)
      setError('')
      setMessage('Workspace changed. Pick both files again.')
    })
    return () => {
      current.current++
      cleanup?.()
      void bridge?.ponoSessionStudyCancel?.().catch(() => undefined)
    }
  }, [bridge])

  if (!bridge?.ponoSessionStudyPick || !bridge.ponoSessionStudyRun) return null

  const fail = (err: Failure['error']) => {
    if (err.code === 'cancelled') setMessage(err.message)
    else {
      setError(err.message)
      if (err.code === 'file-changed' || err.code === 'selection-expired') {
        setBars(null)
        setSchedule(null)
        setSample(false)
      }
    }
  }

  const clear = () => {
    setError('')
    setMessage('')
    setReport(null)
  }

  const pick = async (role: FileRole) => {
    if (busy) return
    const token = ++current.current
    setError('')
    setMessage('')
    setBusy('pick')
    try {
      const result = await bridge.ponoSessionStudyPick!(role)
      if (token !== current.current) return
      if (!result.ok) return fail(result.error)
      if (sample) {
        setSample(false)
        setBars(null)
        setSchedule(null)
      }
      if (role === 'bars') setBars(result.selection)
      else setSchedule(result.selection)
      setReport(null)
    } catch {
      if (token === current.current) setError('The desktop file picker did not return.')
    } finally {
      if (token === current.current) setBusy(null)
    }
  }

  const run = async (offset: number) => {
    if (!bars || !schedule || busy) return
    const token = ++current.current
    setError('')
    setReport(null)
    setMessage('Reading the selected files and running the study locally.')
    setBusy('run')
    try {
      const result = await bridge.ponoSessionStudyRun!({
        barsToken: bars.token, scheduleToken: schedule.token, symbol: symbol.trim(),
        seconds: Number(seconds), timezone, offset
      })
      if (token !== current.current) return
      setMessage('')
      if (!result.ok) return fail(result.error)
      setReport(result.result)
    } catch {
      if (token === current.current) {
        setError('The desktop study did not return.')
        setMessage('')
      }
    } finally {
      if (token === current.current) setBusy(null)
    }
  }

  const runSample = async () => {
    if (busy || !bridge.ponoSessionStudyExample) return
    const token = ++current.current
    setError('')
    setReport(null)
    setMessage('Running the bundled synthetic session study.')
    setBusy('run')
    try {
      const selected = await bridge.ponoSessionStudyExample()
      if (token !== current.current) return
      if (!selected.ok) { setMessage(''); return fail(selected.error) }
      setSample(true)
      setBars(selected.bars)
      setSchedule(selected.schedule)
      setSymbol('DEMO')
      setSeconds('60')
      setZone(null)
      const result = await bridge.ponoSessionStudyRun!({
        barsToken: selected.bars.token, scheduleToken: selected.schedule.token,
        symbol: 'DEMO', seconds: 60, timezone: null, offset: 0
      })
      if (token !== current.current) return
      setMessage('')
      if (!result.ok) return fail(result.error)
      setReport(result.result)
    } catch {
      if (token === current.current) {
        setError('The bundled sample could not run.')
        setMessage('')
      }
    } finally {
      if (token === current.current) setBusy(null)
    }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    void run(0)
  }

  return (
    <section className={localResult} aria-label="Historical session study">
      <p className="pono-workbench-kicker">Local historical analysis</p>
      <h3>Session Study</h3>
      <p>Compare opening gaps, previous-session levels, ranges and volatility. No model or market feed is used.</p>
      <p>Use normalized intraday OHLC data and an explicit schedule CSV with session, start and end columns. Include the UTC offset in each boundary. You may add an exclusions column for breaks.</p>
      <form onSubmit={submit}>
        <div className="pono-workbench-actions">
          <button className={action} type="button" disabled={busy !== null} onClick={() => void pick('bars')}>Choose price data</button>
          <span>{bars?.name ?? 'No price data selected'}</span>
          <button className={action} type="button" disabled={busy !== null} onClick={() => void pick('schedule')}>Choose session schedule</button>
          <span>{schedule?.name ?? 'No schedule selected'}</span>
        </div>
        <div className="pono-workbench-actions">
          <label htmlFor={id + '-symbol'}>Instrument</label>
          <input id={id + '-symbol'} value={symbol} required maxLength={96} disabled={busy !== null || sample}
                 onChange={e => { setSymbol(e.target.value); clear() }} />
          <label htmlFor={id + '-seconds'}>Native bar seconds</label>
          <input id={id + '-seconds'} type="number" min={1} max={86400} step={1} value={seconds} required disabled={busy !== null || sample}
                 onChange={e => { setSeconds(e.target.value); clear() }} />
          <label htmlFor={id + '-zone'}>Validate schedule offsets</label>
          <select id={id + '-zone'} value={timezone ?? ''} disabled={busy !== null}
                  onChange={e => { setZone(e.target.value === 'UTC' || e.target.value === 'America/New_York' ? e.target.value : null); clear() }}>
            <option value="">Use the explicit offsets in the file</option>
            <option value="America/New_York">New York (ET)</option>
            <option value="UTC">UTC</option>
          </select>
        </div>
        <div className="pono-workbench-actions">
          <button className={action} type="submit" disabled={!bars || !schedule || !symbol.trim() || busy !== null}>Run local study</button>
          {bridge.ponoSessionStudyExample && <button className={action} type="button" disabled={busy !== null}
            onClick={() => void runSample()}>Run sample</button>}
          {busy === 'run' && <button className={action} type="button" onClick={() => {
            void bridge.ponoSessionStudyCancel?.().catch(() => undefined)
          }}>Stop study</button>}
        </div>
      </form>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
      {report && (
        <section aria-label="Session study results" aria-live="polite">
          {sample && <p>Synthetic sample, not market data.</p>}
          <p>{report.summary.complete} of {report.summary.sessions} supplied sessions had complete coverage. {report.summary.compared} comparisons qualified.</p>
          <p>Times are shown in New York time. A bar spanning a level is not proof of a fill. Missing data or a missing supplied prior session can make comparisons unavailable.</p>
          <div className="pono-workbench-table-wrap">
            <table>
              <caption>Session results</caption>
              <thead><tr><th scope="col">Session</th><th scope="col">Coverage</th><th scope="col">Observed range</th>
                <th scope="col">Opening gap</th><th scope="col">Prior close span on gap</th>
                <th scope="col">Prior midpoint span</th><th scope="col">Realized volatility</th></tr></thead>
              <tbody>{report.sessions.map(r => {
                const verified = r.comparison.status === 'verified_grid'
                return <tr key={r.session}>
                  <th scope="row">{r.session}</th>
                  <td>{r.coverage === 'complete' ? 'Complete' : String(r.missing_count) + ' missing'}</td>
                  <td>{known(r.observed.range_points)}</td>
                  <td>{known(r.comparison.gap_points)}</td>
                  <td>{r.comparison.gap_points === 0 ? 'No gap' : timeLabel(r.comparison.first_gap_close_level_span, verified)}</td>
                  <td>{timeLabel(r.comparison.first_bar_spanning_levels?.previous_midpoint ?? null, verified)}</td>
                  <td>{r.realized_volatility.realized_unannualized === null ? 'Unavailable'
                    : (100 * r.realized_volatility.realized_unannualized).toFixed(3) + '% (not annualized)'}</td>
                </tr>
              })}</tbody>
            </table>
          </div>
          <div className="pono-workbench-actions">
            {report.offset > 0 && <button className={action} type="button" onClick={() => void run(Math.max(0, report.offset - 50))}>Previous 50</button>}
            {report.next_offset !== null && <button className={action} type="button" onClick={() => void run(report.next_offset!)}>Next 50</button>}
          </div>
        </section>
      )}
    </section>
  )
}
