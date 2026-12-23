import { type FormEvent, useState } from 'react'

export type MappedCsvSelection = { token: string; name: string }
export type MappedCsvDelimiter = 'comma' | 'tab' | 'semicolon'
export type MappedCsvHeaderRequest = { csvToken: string; delimiter: MappedCsvDelimiter; headerRow: number }
export type MappedCsvMapping = MappedCsvHeaderRequest & {
  vendor: 'mapped-csv'; symbol: string; sourceLabel: string; seconds: number
  timeLabel: 'start' | 'end'; timezone?: string; closePolicy: 'closed' | 'drop-last' | 'drop-marked'
  timestampFormat: 'iso' | 'us-24h' | 'us-12h'
  timestampColumn: string; openColumn: string; highColumn: string; lowColumn: string; closeColumn: string
  volumeColumn?: string; symbolColumn?: string; provisionalColumn?: string
  rangeStart?: string; rangeEnd?: string
}

const action = 'pono-workbench-action'
const requiredFields = ['timestamp', 'open', 'high', 'low', 'close'] as const
const optionalFields = ['volume', 'symbol', 'provisional'] as const
const explicitRange = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/

export function MappedCsvImport({ selection, busy, onPick, onClear, onReadHeaders, onConvert }: {
  selection: MappedCsvSelection | null; busy: boolean
  onPick: () => Promise<void>; onClear: () => void
  onReadHeaders: (request: MappedCsvHeaderRequest) => Promise<string[] | null>
  onConvert: (mapping: MappedCsvMapping) => Promise<void>
}) {
  const [delimiter, setDelimiter] = useState('')
  const [headerRow, setHeaderRow] = useState('')
  const [headers, setHeaders] = useState<string[] | null>(null)
  const [manual, setManual] = useState(false)
  const [note, setNote] = useState('')
  const [timestampFormat, setTimestampFormat] = useState('')
  const [policy, setPolicy] = useState('')
  const [range, setRange] = useState(false)
  const isDelimiter = (value: string): value is MappedCsvDelimiter => ['comma','tab','semicolon'].includes(value)
  const validRow = Number.isSafeInteger(Number(headerRow)) && Number(headerRow) >= 1 && Number(headerRow) <= 1000
  const clearChoices = () => { setHeaders(null); setManual(false); setNote('') }
  const matchesExporter = Boolean(headers && ['bar_index','bar_start_new_york','bar_end_new_york','is_provisional','trading_day_source']
    .every(name => headers.some(header => header.toLowerCase() === name)))

  async function readHeaders() {
    if (!selection || !isDelimiter(delimiter) || !validRow || busy) return
    const values = await onReadHeaders({ csvToken: selection.token, delimiter, headerRow: Number(headerRow) })
    if (values) { setHeaders(values); setManual(false); setNote('') }
    else { setHeaders(null); setManual(true); setNote('Header lookup unavailable. Enter the exact header names manually.') }
  }

  function mappingField(field: typeof requiredFields[number] | typeof optionalFields[number], required: boolean) {
    return <label key={field}>Mapped {field} header {required ? '' : '(optional)'}
      {headers && !manual ? <select name={field} defaultValue="" required={required || (field === 'provisional' && policy === 'drop-marked')}>
        <option value="">{required ? 'Choose header' : 'Not mapped'}</option>
        {headers.map(header => <option key={header} value={header}>{header}</option>)}
      </select> : <input name={field} maxLength={128} required={required || (field === 'provisional' && policy === 'drop-marked')} />}
    </label>
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selection || busy || !isDelimiter(delimiter) || !validRow) return
    const form = new FormData(event.currentTarget)
    const value = (key: string) => String(form.get(key) ?? '').trim()
    const symbol = value('instrument'), sourceLabel = value('source-label'), seconds = Number(value('seconds'))
    const format = value('timestamp-format'), timeLabel = value('time-label'), timezone = value('timezone'), closePolicy = value('close-policy')
    const [timestampColumn, openColumn, highColumn, lowColumn, closeColumn] = requiredFields.map(value)
    const [volumeColumn, symbolColumn, provisionalColumn] = optionalFields.map(value)
    const names = [timestampColumn, openColumn, highColumn, lowColumn, closeColumn, ...[volumeColumn,symbolColumn,provisionalColumn].filter(Boolean)]
    const rangeStart = range ? value('range-start') : '', rangeEnd = range ? value('range-end') : ''
    if (!symbol || !sourceLabel || !Number.isSafeInteger(seconds) || seconds < 1 || seconds > 86399 ||
        (format !== 'iso' && format !== 'us-24h' && format !== 'us-12h') ||
        (timeLabel !== 'start' && timeLabel !== 'end') || (format !== 'iso' && !timezone) ||
        (closePolicy !== 'closed' && closePolicy !== 'drop-last' && closePolicy !== 'drop-marked') ||
        (closePolicy === 'drop-marked' && !provisionalColumn) || names.some(name => !name) ||
        new Set(names.map(name => name.toLowerCase())).size !== names.length ||
        (range && (!explicitRange.test(rangeStart) || !explicitRange.test(rangeEnd) ||
          !Number.isFinite(Date.parse(rangeStart)) || !Number.isFinite(Date.parse(rangeEnd)) || Date.parse(rangeStart) >= Date.parse(rangeEnd)))) {
      setNote('Confirm distinct headers, exact instrument/source, interval, timestamp convention, timezone when needed, close policy and valid optional range.')
      return
    }
    setNote('')
    await onConvert({ vendor: 'mapped-csv', csvToken: selection.token, delimiter, headerRow: Number(headerRow),
      symbol, sourceLabel, seconds, timestampFormat: format, timeLabel, closePolicy,
      timestampColumn, openColumn, highColumn, lowColumn, closeColumn,
      ...(timezone ? { timezone } : {}), ...(volumeColumn ? { volumeColumn } : {}),
      ...(symbolColumn ? { symbolColumn } : {}), ...(provisionalColumn ? { provisionalColumn } : {}),
      ...(range ? { rangeStart, rangeEnd } : {}) })
  }

  return <details open={selection ? true : undefined}>
    <summary>Import large custom CSV history (up to 2 GiB)</summary>
    <form className="pono-workbench-form" aria-label="Custom CSV history mapping" onSubmit={submit}>
      <p>Map your own wide price-history export without losing extra source columns. The original is read-only; conversion validates every input row, even outside an optional range. Up to two million data rows; large files can take several minutes.</p>
      <fieldset disabled={busy} className="pono-workbench-fields">
        <button className={action} type="button" onClick={() => void onPick()}>Choose custom CSV</button>
        {selection && <>
          <p>Selected CSV: <strong>{selection.name}</strong></p>
          <button className={action} type="button" onClick={onClear}>Clear selected CSV</button>
          <label>CSV delimiter <select value={delimiter} onChange={event => { setDelimiter(event.target.value); clearChoices() }} required>
            <option value="">Choose delimiter</option><option value="comma">Comma</option>
            <option value="tab">Tab</option><option value="semicolon">Semicolon</option>
          </select></label>
          <label>CSV header row <input value={headerRow} onChange={event => { setHeaderRow(event.target.value); clearChoices() }}
            type="number" min={1} max={1000} required /></label>
          <button className={action} type="button" disabled={!isDelimiter(delimiter) || !validRow} onClick={() => void readHeaders()}>Read CSV header choices</button>
          {matchesExporter && <p>These headers match the custom BarsRequest export schema. If this is that verified exporter, <strong>bar_start_new_york</strong> is already a New York bar start; choose Start and America/New_York, not End. For five-minute history choose 300 seconds. The <strong>is_provisional</strong> 0/1 field can be mapped to drop marked bars. Confirm the actual instrument and rollover/adjustment label yourself. No fields are preselected.</p>}
          {headers && <label><input type="checkbox" checked={manual} onChange={event => setManual(event.target.checked)} /> Enter exact CSV headers manually</label>}
          <label>CSV instrument <input name="instrument" required maxLength={96} placeholder="Exact exported instrument" /></label>
          <label>CSV source label <input name="source-label" required maxLength={80} placeholder="e.g. Continuous, unadjusted (if verified)" /></label>
          {requiredFields.map(field => mappingField(field,true))}
          {optionalFields.map(field => mappingField(field,false))}
          <label>CSV timestamp format <select name="timestamp-format" value={timestampFormat} onChange={event => setTimestampFormat(event.target.value)} required>
            <option value="">Confirm format</option><option value="iso">ISO date and time</option>
            <option value="us-24h">US month/day/year, 24-hour</option><option value="us-12h">US month/day/year, AM/PM</option>
          </select></label>
          <label>CSV timezone for naive times <input name="timezone" required={timestampFormat !== '' && timestampFormat !== 'iso'} maxLength={64} placeholder="e.g. America/New_York" /></label>
          <label>CSV original interval (seconds) <input name="seconds" type="number" min={1} max={86399} step={1} required /></label>
          <label>CSV timestamp convention <select name="time-label" defaultValue="" required>
            <option value="">Confirm convention</option><option value="start">Bar start</option><option value="end">Bar end</option>
          </select></label>
          <label>CSV close policy <select name="close-policy" value={policy} onChange={event => setPolicy(event.target.value)} required>
            <option value="">Confirm close policy</option><option value="closed">All bars confirmed closed</option>
            <option value="drop-last">Drop final bar (chronological rows)</option><option value="drop-marked">Drop explicitly marked provisional (1)</option>
          </select></label>
          <label><input type="checkbox" checked={range} onChange={event => setRange(event.target.checked)} /> Convert only a precise bar-start range</label>
          {range && <>
            <label>CSV range start (inclusive, offset required) <input name="range-start" required placeholder="2026-06-01T09:30:00-04:00" /></label>
            <label>CSV range end (exclusive, offset required) <input name="range-end" required placeholder="2026-06-01T16:00:00-04:00" /></label>
          </>}
        </>}
      </fieldset>
      {note && <p role="status">{note}</p>}
      {selection && <button className={action} type="submit" disabled={busy || !isDelimiter(delimiter) || !validRow}>Convert selected custom CSV</button>}
    </form>
  </details>
}
