import { type FormEvent, useId, useState } from 'react'

import { writeClipboardText } from '@/lib/clipboard'

type Vendor = 'normalized' | 'tradingview' | 'ninjatrader-minute'
type Selection = { token: string; name: string; format: 'csv' | 'parquet' | 'txt' }
type Failure = { ok: false; error: { code: string; message: string } }
type PickResult = { ok: true; selection: Selection } | Failure
type AnalyzeResult = { ok: true; result: Record<string, unknown> } | Failure

type BarsBridge = {
  ponoBarsPick?: () => Promise<PickResult>
  ponoBarsExample?: () => Promise<PickResult>
  ponoBarsAnalyze?: (request: {
    token: string
    symbol: string
    source?: string
    vendor?: Vendor
    timezone?: string
    timeLabel?: 'start' | 'end'
    closedPolicy?: 'confirmed-closed' | 'drop-last'
    priceType?: 'last' | 'bid' | 'ask'
    volumeColumn?: string
    seconds?: number
    level?: number
    start?: string
    end?: string
  }) => Promise<AnalyzeResult>
  ponoBarsCancel?: () => Promise<boolean>
}

const sampleCommand =
  'python skills/finance/pono-bars/scripts/bars.py skills/finance/pono-bars/example.csv --symbol DEMO --source synthetic --seconds 60 --level 101'

function readBridge(): BarsBridge | undefined {
  return window.hermesDesktop as (typeof window.hermesDesktop & BarsBridge) | undefined
}

const initialFields = {
  symbol: '',
  source: '',
  seconds: '',
  level: '',
  start: '',
  end: '',
  timezone: '',
  timeLabel: '',
  closedPolicy: '',
  priceType: '',
  volumeColumn: ''
}
const formatLabels: Record<Vendor, string> = {
  normalized: 'Normalized CSV or Parquet',
  tradingview: 'TradingView chart CSV',
  'ninjatrader-minute': 'NinjaTrader Historical Data Minute TXT'
}

function displayValue(value: unknown, fallback = 'Not checked'): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value)
  }

  return typeof value === 'string' && value.length > 0 ? value : fallback
}

function ResultView({ result }: { result: Record<string, unknown> }) {
  const [feedback, setFeedback] = useState('')
  const coverage =
    result.coverage && typeof result.coverage === 'object'
      ? (result.coverage as { status?: unknown; expected_count?: unknown; missing_count?: unknown })
      : undefined
  const coverageLabel =
    coverage?.status === 'complete'
      ? 'Complete for requested bounds'
      : coverage?.status === 'incomplete'
        ? 'Incomplete for requested bounds'
        : 'Not checked'
  const provenance =
    result.import && typeof result.import === 'object' ? (result.import as Record<string, unknown>) : null
  const vendorName =
    provenance?.vendor === 'tradingview'
      ? 'TradingView chart CSV'
      : provenance?.vendor === 'ninjatrader-minute'
        ? 'NinjaTrader Historical Data Minute TXT'
        : null
  const hasLevel = typeof result.level === 'number'
  const firstObserved =
    result.first_observed_bar_spanning_level ??
    result.observed_first_bar_spanning_level ??
    result.first_bar_spanning_level
  const copy = async () => {
    try {
      await writeClipboardText(JSON.stringify(result, null, 2))
      setFeedback('Result copied.')
    } catch {
      setFeedback('Clipboard unavailable.')
    }
  }

  return (
    <section
      className="pono-workbench-results"
      data-testid="pono-price-results"
      aria-label="Price history result"
      aria-live="polite"
    >
      <p className="pono-workbench-kicker">Local snapshot · not live data</p>
      <h3>
        {displayValue(result.symbol, 'Price bars')} · {displayValue(result.source, 'Source not supplied')}
      </h3>
      <dl className="pono-workbench-stats">
        {[
          ['Bars', result.count],
          ['High', result.high],
          ['Low', result.low],
          ['Range (points)', result.range_points]
        ].map(([label, value]) => (
          <div key={String(label)}>
            <dt>{String(label)}</dt>
            <dd>{displayValue(value)}</dd>
          </div>
        ))}
      </dl>
      <dl className="pono-workbench-details">
        {provenance && vendorName && (
          <>
            <dt>Imported format</dt>
            <dd>{vendorName}</dd>
            <dt>Timestamp basis</dt>
            <dd>
              Input bar {displayValue(provenance.input_time_label)} → output bar{' '}
              {displayValue(provenance.output_time_label)} ({displayValue(provenance.output_timezone)})
            </dd>
            {provenance.naive_timezone && typeof provenance.naive_timezone === 'string' ? (
              <>
                <dt>Timezone for unstamped offsets</dt>
                <dd>{provenance.naive_timezone}</dd>
              </>
            ) : null}
            {typeof provenance.price_type === 'string' ? (
              <>
                <dt>Export price type</dt>
                <dd>{provenance.price_type}</dd>
              </>
            ) : null}
            {provenance.drop_last === true && (
              <>
                <dt>Final exported row excluded</dt>
                <dd>Yes</dd>
              </>
            )}
          </>
        )}
        <dt>First bar</dt>
        <dd>{displayValue(result.first)}</dd>
        <dt>Last bar</dt>
        <dd>{displayValue(result.last)}</dd>
        <dt>Duplicate rows</dt>
        <dd>{displayValue(result.duplicates)}</dd>
        <dt>Irregular steps</dt>
        <dd>{displayValue(result.irregular_steps)}</dd>
        <dt>Bars missing volume</dt>
        <dd>{displayValue(result.missing_volume)}</dd>
        <dt>Coverage</dt>
        <dd>{coverageLabel}</dd>
        {coverage && typeof coverage.expected_count === 'number' && (
          <>
            <dt>Expected / missing bars</dt>
            <dd>
              {displayValue(coverage.expected_count)} / {displayValue(coverage.missing_count)}
            </dd>
          </>
        )}
        {hasLevel && (
          <>
            <dt>First observed bar spanning {displayValue(result.level)}</dt>
            <dd>{displayValue(firstObserved, 'None in loaded bars')}</dd>
          </>
        )}
      </dl>
      {hasLevel && (
        <p>
          A bar spanning a level does not establish a fill, the exact touch time, or the order of moves inside that bar.
        </p>
      )}
      {coverage?.status !== 'complete' && (
        <p>Do not treat this snapshot as a complete session. Holidays and scheduled breaks are not inferred here.</p>
      )}
      <div className="pono-workbench-actions">
        <button type="button" className="pono-workbench-action" onClick={() => void copy()}>
          Copy result JSON
        </button>
        <span className="pono-workbench-feedback" role="status">
          {feedback}
        </span>
      </div>
    </section>
  )
}

export function PriceHistory() {
  const id = useId()
  const [vendor, setVendor] = useState<Vendor>('normalized')
  const [selection, setSelection] = useState<Selection | null>(null)
  const [fields, setFields] = useState(initialFields)
  const [result, setResult] = useState<Record<string, unknown> | null>(null)
  const [busy, setBusy] = useState<'pick' | 'run' | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const bridge = readBridge()

  if (!bridge?.ponoBarsPick || !bridge.ponoBarsAnalyze) {
    return (
      <section className="pono-workbench-card" aria-label="Local price tool availability">
        <p className="pono-workbench-kicker">Local desktop required</p>
        <h3>Analyze a price file</h3>
        <p>
          The file picker is available in a desktop build with the local price tool. You can also run this sample from
          the assembled desktop root in a terminal.
        </p>
        <code className="pono-workbench-command-text">{sampleCommand}</code>
      </section>
    )
  }

  const pick = async () => {
    setBusy('pick')
    setError('')
    setNotice('')
    try {
      const response = await bridge.ponoBarsPick!()
      if (!response.ok) {
        if (response.error.code !== 'cancelled' && response.error.code !== 'CANCELLED') {
          setError(response.error.message)
        }
        return
      }
      setSelection(response.selection)
      setFields(initialFields)
      setResult(null)
    } catch {
      setError('Could not open the local file picker.')
    } finally {
      setBusy(null)
    }
  }

  const run = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!selection || busy) {
      return
    }
    const { symbol, source, seconds, level, start, end, timezone, timeLabel, closedPolicy, priceType, volumeColumn } =
      fields
    if (!symbol.trim() || (vendor === 'normalized' && !source.trim())) {
      setError(
        vendor === 'normalized'
          ? 'Enter the exact symbol and where the file came from.'
          : 'Enter the exact symbol or contract.'
      )
      return
    }
    const validFormat =
      vendor === 'ninjatrader-minute'
        ? selection.format === 'txt'
        : vendor === 'tradingview'
          ? selection.format === 'csv'
          : selection.format === 'csv' || selection.format === 'parquet'
    if (!validFormat) {
      setError(
        vendor === 'ninjatrader-minute'
          ? 'Choose a NinjaTrader Minute TXT export.'
          : vendor === 'tradingview'
            ? 'Choose a TradingView CSV export.'
            : 'Choose a normalized CSV or Parquet file.'
      )
      return
    }
    if (vendor === 'tradingview' && (!timeLabel || !closedPolicy)) {
      setError('Choose how timestamps and the final exported row should be interpreted.')
      return
    }
    if (vendor === 'ninjatrader-minute' && !priceType) {
      setError('Choose the price type used on the NinjaTrader export.')
      return
    }
    if (
      vendor !== 'ninjatrader-minute' &&
      !seconds &&
      (start.trim() || (vendor === 'tradingview' && timeLabel === 'end'))
    ) {
      setError('Enter the bar size in seconds for end-labeled timestamps or a coverage check.')
      return
    }
    if (Boolean(start.trim()) !== Boolean(end.trim())) {
      setError('Enter both bounds, or leave both blank for a snapshot.')
      return
    }
    setBusy('run')
    setError('')
    setNotice('')
    setResult(null)
    try {
      const response = await bridge.ponoBarsAnalyze!({
        token: selection.token,
        symbol: symbol.trim(),
        ...(vendor === 'normalized' ? { source: source.trim() } : { vendor }),
        ...(vendor === 'ninjatrader-minute'
          ? { seconds: 60, priceType: priceType as 'last' | 'bid' | 'ask' }
          : seconds
            ? { seconds: Number(seconds) }
            : {}),
        ...(vendor === 'tradingview'
          ? {
              timeLabel: timeLabel as 'start' | 'end',
              closedPolicy: closedPolicy as 'confirmed-closed' | 'drop-last',
              ...(timezone.trim() ? { timezone: timezone.trim() } : {}),
              ...(volumeColumn.trim() ? { volumeColumn: volumeColumn.trim() } : {})
            }
          : {}),
        ...(level ? { level: Number(level) } : {}),
        ...(start.trim() ? { start: start.trim(), end: end.trim() } : {})
      })
      if (response.ok) {
        setResult(response.result)
      } else {
        setError(response.error.message)
      }
    } catch {
      setError('Could not run the local price tool. Check the desktop runtime and try again.')
    } finally {
      setBusy(null)
    }
  }

  const sample = async () => {
    if (!bridge.ponoBarsExample || busy) {
      return
    }
    setBusy('run')
    setError('')
    setNotice('')
    setResult(null)
    try {
      const demo = await bridge.ponoBarsExample()
      if (!demo.ok) {
        setError(demo.error.message)
        return
      }
      const sampleFields = {
        ...initialFields,
        symbol: 'DEMO',
        source: 'synthetic',
        seconds: '60',
        level: '101'
      }
      setVendor('normalized')
      setSelection(demo.selection)
      setFields(sampleFields)
      const response = await bridge.ponoBarsAnalyze!({
        token: demo.selection.token,
        symbol: 'DEMO',
        source: 'synthetic',
        seconds: 60,
        level: 101
      })
      if (response.ok) {
        setResult(response.result)
      } else {
        setError(response.error.message)
      }
    } catch {
      setError('Could not run the bundled sample.')
    } finally {
      setBusy(null)
    }
  }

  const cancel = async () => {
    try {
      if (await bridge.ponoBarsCancel?.()) {
        setNotice('Cancellation requested.')
      }
    } catch {
      setNotice('The local tool did not accept cancellation.')
    }
  }

  const update = (name: keyof typeof initialFields, value: string) => {
    setFields(current => ({ ...current, [name]: value }))
    setResult(null)
    setError('')
  }

  return (
    <div className="pono-workbench-history">
      <section className="pono-workbench-card">
        <p className="pono-workbench-kicker">Local · no AI or sign-in</p>
        <h3>Analyze a price file</h3>
        <p>
          Choose the format you exported for one exact symbol or contract (up to 2 GiB). There is no automatic
          resampling, contract roll, or live data.
        </p>
        <div className="pono-workbench-form pono-workbench-fields">
          <label htmlFor={`${id}-vendor`}>
            File format
            <select
              id={`${id}-vendor`}
              value={vendor}
              disabled={Boolean(busy)}
              onChange={e => {
                setVendor(e.target.value as Vendor)
                setResult(null)
                setError('')
              }}
            >
              {Object.entries(formatLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {vendor === 'normalized' && (
          <p>
            Use normalized OHLC columns with an ISO session date or an intraday timestamp with a UTC offset. Parquet
            requires the optional local PyArrow runtime.
          </p>
        )}
        {vendor === 'tradingview' && (
          <p>
            Use an intraday CSV with ISO timestamps, not numeric epochs. If the export omits offsets, enter the exact
            IANA timezone; ambiguous or nonexistent local times are rejected.
          </p>
        )}
        {vendor === 'ninjatrader-minute' && (
          <p>
            Use a Historical Data Minute TXT export only. The tool reads the documented UTC bar-end timestamps and
            reports one-minute bar starts. Tick and daily exports are not supported here.
          </p>
        )}
        <div className="pono-workbench-actions">
          <button type="button" className="pono-workbench-action" disabled={Boolean(busy)} onClick={() => void pick()}>
            Choose price file
          </button>
          {bridge.ponoBarsExample && (
            <button
              type="button"
              className="pono-workbench-action pono-workbench-primary"
              disabled={Boolean(busy)}
              onClick={() => void sample()}
            >
              Run sample
            </button>
          )}
          {busy === 'run' && bridge.ponoBarsCancel && (
            <button type="button" className="pono-workbench-action" onClick={() => void cancel()}>
              Cancel analysis
            </button>
          )}
        </div>
        {selection && (
          <form className="pono-workbench-form" onSubmit={event => void run(event)} aria-label="Price history settings">
            <p className="pono-workbench-file">
              File: <strong>{selection.name}</strong> · {selection.format.toUpperCase()}
            </p>
            <div className="pono-workbench-fields">
              <label htmlFor={`${id}-symbol`}>
                Symbol
                <input
                  id={`${id}-symbol`}
                  disabled={Boolean(busy)}
                  required
                  maxLength={32}
                  placeholder={vendor === 'ninjatrader-minute' ? 'e.g. MNQ 09-26' : 'e.g. NQH27'}
                  value={fields.symbol}
                  onChange={e => update('symbol', e.target.value)}
                />
              </label>
              {vendor === 'normalized' && (
                <label htmlFor={`${id}-source`}>
                  Source
                  <input
                    id={`${id}-source`}
                    disabled={Boolean(busy)}
                    required
                    maxLength={80}
                    placeholder="e.g. TradingView export"
                    value={fields.source}
                    onChange={e => update('source', e.target.value)}
                  />
                </label>
              )}
              {vendor === 'tradingview' && (
                <>
                  <label htmlFor={`${id}-time-label`}>
                    Timestamp marks
                    <select
                      id={`${id}-time-label`}
                      required
                      value={fields.timeLabel}
                      disabled={Boolean(busy)}
                      onChange={e => update('timeLabel', e.target.value)}
                    >
                      <option value="">Choose start or end</option>
                      <option value="start">Bar start</option>
                      <option value="end">Bar end</option>
                    </select>
                  </label>
                  <label htmlFor={`${id}-close-policy`}>
                    Final exported row
                    <select
                      id={`${id}-close-policy`}
                      required
                      value={fields.closedPolicy}
                      disabled={Boolean(busy)}
                      onChange={e => update('closedPolicy', e.target.value)}
                    >
                      <option value="">Choose how to handle it</option>
                      <option value="confirmed-closed">I verified every row is closed</option>
                      <option value="drop-last">Exclude the final row</option>
                    </select>
                  </label>
                  <label htmlFor={`${id}-timezone`}>
                    Timezone for timestamps without offsets <small>(if needed)</small>
                    <input
                      id={`${id}-timezone`}
                      disabled={Boolean(busy)}
                      maxLength={64}
                      placeholder="e.g. America/New_York"
                      value={fields.timezone}
                      onChange={e => update('timezone', e.target.value)}
                    />
                  </label>
                  <label htmlFor={`${id}-volume`}>
                    Custom volume column <small>(optional)</small>
                    <input
                      id={`${id}-volume`}
                      disabled={Boolean(busy)}
                      maxLength={64}
                      placeholder="Exact CSV header"
                      value={fields.volumeColumn}
                      onChange={e => update('volumeColumn', e.target.value)}
                    />
                  </label>
                </>
              )}
              {vendor === 'ninjatrader-minute' && (
                <label htmlFor={`${id}-price-type`}>
                  NinjaTrader export price type
                  <select
                    id={`${id}-price-type`}
                    required
                    value={fields.priceType}
                    disabled={Boolean(busy)}
                    onChange={e => update('priceType', e.target.value)}
                  >
                    <option value="">Choose the type used to export</option>
                    <option value="last">Last (trades)</option>
                    <option value="bid">Bid</option>
                    <option value="ask">Ask</option>
                  </select>
                </label>
              )}

              {vendor !== 'ninjatrader-minute' && (
                <label htmlFor={`${id}-seconds`}>
                  Bar size in seconds{' '}
                  {vendor === 'tradingview' && fields.timeLabel === 'end' ? '' : <small>(optional)</small>}
                  <input
                    id={`${id}-seconds`}
                    disabled={Boolean(busy)}
                    type="number"
                    min={1}
                    max={86400}
                    step={1}
                    placeholder="e.g. 300"
                    value={fields.seconds}
                    onChange={e => update('seconds', e.target.value)}
                  />
                </label>
              )}
              <label htmlFor={`${id}-level`}>
                Price level <small>(optional)</small>
                <input
                  id={`${id}-level`}
                  disabled={Boolean(busy)}
                  type="number"
                  step="any"
                  placeholder="e.g. 27972.50"
                  value={fields.level}
                  onChange={e => update('level', e.target.value)}
                />
              </label>
            </div>
            <details>
              <summary>Check coverage between two timestamps</summary>
              <p>
                Use ISO timestamps with a UTC offset, a bar size in seconds, and an exclusive end. Use one continuous
                interval without a scheduled break.
              </p>
              <div className="pono-workbench-fields">
                <label htmlFor={`${id}-start`}>
                  Start (inclusive)
                  <input
                    id={`${id}-start`}
                    disabled={Boolean(busy)}
                    maxLength={48}
                    placeholder="2026-12-22T09:30:00-05:00"
                    value={fields.start}
                    onChange={e => update('start', e.target.value)}
                  />
                </label>
                <label htmlFor={`${id}-end`}>
                  End (exclusive)
                  <input
                    id={`${id}-end`}
                    disabled={Boolean(busy)}
                    maxLength={48}
                    placeholder="2026-12-22T10:00:00-05:00"
                    value={fields.end}
                    onChange={e => update('end', e.target.value)}
                  />
                </label>
              </div>
            </details>
            <button className="pono-workbench-action pono-workbench-primary" type="submit" disabled={Boolean(busy)}>
              Analyze file
            </button>
          </form>
        )}
        {(busy || notice) && (
          <p role="status">{notice || (busy === 'pick' ? 'Waiting for file selection…' : 'Analyzing locally…')}</p>
        )}
        {error && (
          <p role="alert" className="pono-workbench-error">
            {error}
          </p>
        )}
      </section>
      {result && <ResultView result={result} />}
    </div>
  )
}
