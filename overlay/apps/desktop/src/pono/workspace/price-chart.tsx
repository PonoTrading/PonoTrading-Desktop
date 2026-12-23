import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react'

import { type ChartBar, type ChartWindow, type ChartStyle, type DisplayZone, type IndicatorPeriods, PriceChartPlot } from './price-chart-plot'

import { ObservedChart } from './observed-chart'
import { ChartLevels, type LevelSet } from './chart-levels'
import { useChartReplay } from './chart-replay'
import { MappedCsvImport, type MappedCsvMapping, type MappedCsvSelection, type MappedCsvHeaderRequest } from './mapped-csv-import'

type FileGrant = { token: string; name: string; format: 'csv' | 'parquet' }
type Failure = { ok: false; error: { code: string; message: string } }
type Pick = { ok: true; selection: FileGrant } | Failure
type WorkbookSelection = { token: string; name: string }
type WorkbookMetadata = { sheets: string[]; dateSystem: '1900' | '1904'; sheet?: string; headerRow?: number; headers?: string[] }
type WorkbookMapping = {
  vendor: 'xlsx'; workbookToken: string; symbol: string; seconds: number; timeLabel: 'start' | 'end'
  closePolicy: 'closed' | 'drop-last'; timezone?: string; volumeColumn?: string
  sheet: string; headerRow: number; timestampFormat: 'iso' | 'excel-serial'; dateSystem?: '1900' | '1904'
  timestampColumn: string; openColumn: string; highColumn: string; lowColumn: string; closeColumn: string
}
type VendorMapping = WorkbookMapping
  | { vendor: 'tradingview'; symbol: string; seconds: number; timeLabel: 'start' | 'end'; closePolicy: 'closed' | 'drop-last'; timezone?: string; volumeColumn?: string }
  | { vendor: 'ninjatrader-minute'; symbol: string; priceType: 'last' | 'bid' | 'ask' }
type HistoryMapping = VendorMapping | MappedCsvMapping
type NormalizationReceipt = {
  originalName: string
  vendor: HistoryMapping['vendor']
  count: number
  first: string
  last: string
  seconds: number
  inputTimeLabel: 'start' | 'end'
  outputTimeLabel: 'start'
  outputTimezone: 'UTC'
  timezone?: string
  closePolicy?: 'closed' | 'drop-last' | 'drop-marked'
  priceType?: 'last' | 'bid' | 'ask'
  volumeColumn?: string
  sheet?: string; headerRow?: number; dateSystem?: '1900' | '1904'; timestampFormat?: 'iso' | 'excel-serial' | 'us-24h' | 'us-12h'
  delimiter?: string; provisionalColumn?: string; sourceLabel?: string; rangeStart?: string | null; rangeEnd?: string | null
  inputRows?: number; outsideRangeRows?: number; droppedLastRows?: number; droppedMarkedRows?: number
}
type Normalize = { ok: true; selection: FileGrant; normalization: NormalizationReceipt } | Failure
type Request = {
  token: string
  symbol: string
  source: string
  start: string
  end: string
  seconds: number
  aggregateSeconds?: number
  limit: number
  indicators?: IndicatorPeriods
}
type ChartMetadata = {
  state: 'ready'
  mode: 'indexed'
  symbol: string | null
  source: string
  base_seconds: number | null
  count: number
  duplicates: number
  first: string
  last: string
  interval_evidence: {
    min_positive_seconds: number | null
    gcd_seconds: number | null
    uniform_delta: boolean
    count_deltas: number
  }
}
type ChartBridge = {
  ponoChartInspect?(request: { token: string }): Promise<{ ok: true; result: ChartMetadata } | Failure>
  ponoChartPick(): Promise<Pick>
  ponoChartWorkbookMetadata?(options: { workbookToken: string; sheet?: string; headerRow?: number }): Promise<{ ok: true; metadata: WorkbookMetadata } | Failure>
  ponoChartPickWorkbook?(): Promise<{ ok: true; selection: WorkbookSelection } | Failure>
  ponoChartPickMappedCsv?(): Promise<{ ok: true; selection: MappedCsvSelection } | Failure>
  ponoChartMappedCsvHeaders?(request: MappedCsvHeaderRequest): Promise<{ ok: true; metadata: { headers: string[]; delimiter: string; headerRow: number } } | Failure>
  ponoChartNormalize?(mapping: HistoryMapping): Promise<Normalize>
  ponoChartSaveCopy?(request:{token:string}): Promise<{ok:true;result:{name:string;bytes:number;count:number;first:string;last:string;seconds:number;vendor:string;rangeStart:string|null;rangeEnd:string|null;outputTimezone:'UTC';outputTimeLabel:'start'}}|Failure>
  ponoChartRelease?(token: string): Promise<boolean>
  ponoChartReload(request: { token: string }): Promise<Pick>
  ponoChartWindow(request: Request): Promise<{ ok: true; result: ChartWindow } | Failure>
  ponoChartCancel(): Promise<boolean>
  onPonoChartProgress?(listener: (state: 'indexing' | 'loading' | 'idle') => void): () => void
  onPonoChartInvalidated?(listener: () => void): () => void
}

const startSample = Date.parse('2026-02-12T14:30:00Z')
const demo: ChartWindow = {
  symbol: 'DEMO',
  source: 'Synthetic example',
  start: new Date(startSample).toISOString(),
  end_exclusive: new Date(startSample + 72 * 60_000).toISOString(),
  base_seconds: 60,
  bucket_seconds: 60,
  next_start: null,
  coverage: { status: 'incomplete', expected_count: 72, observed_count: 67, missing_count: 5 },
  bars: Array.from({ length: 72 }, (_, i): ChartBar | null => {
    if (i >= 30 && i < 35) return null
    const rate = (n: number) =>
      Math.round((100 + n * 0.023 + Math.sin(n / 7) * 0.69 + Math.cos(n * 1.7) * 0.34) * 100) / 100
    const open = rate(i),
      close = rate(i + 1)
    return {
      timestamp: new Date(startSample + i * 60_000).toISOString(),
      open,
      close,
      high: +(Math.max(open, close) + 0.15 + (i % 4) * 0.03).toFixed(2),
      low: +(Math.min(open, close) - 0.12 - (i % 5) * 0.03).toFixed(2),
      volume: 120 + ((i * 4) % 80),
      complete: true
    }
  }).filter((bar): bar is ChartBar => Boolean(bar))
}
const action = 'pono-workbench-action'
const explicitIso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2})$/
const pageLimit = 360
const defaultIndicators: IndicatorPeriods = { sma: 10, ema: 20, rsi: 14, atr: 20 }
const pageTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
  timeZoneName: 'short'
})

// The browser represents milliseconds only. Do not round native sub-ms offsets
// when deriving an adjacent chart request.
function exactChartStamp(stamp: string) {
  return explicitIso.test(stamp) && !/[1-9]/.test((stamp.match(/\.(\d+)(?:Z|[+-]\d{2}:\d{2})$/)?.[1] ?? '').slice(3))
}

function chartHints(metadata: ChartMetadata) {
  const first = Date.parse(metadata.first),
    last = Date.parse(metadata.last)
  if (!metadata.count || !Number.isFinite(first) || !Number.isFinite(last) || last < first) return null
  const base = metadata.base_seconds
  const confirmed = typeof base === 'number' && Number.isSafeInteger(base) && base >= 1 && base <= 86400 ? base : null
  const observed = metadata.interval_evidence?.min_positive_seconds
  const measured =
    typeof observed === 'number' && Number.isSafeInteger(observed) && observed >= 1 && observed <= 86400
      ? observed
      : null
  const span = confirmed ?? measured
  const start = span ? Math.max(first, last - (pageLimit - 1) * span * 1000) : first
  const end = span ? last + span * 1000 : last
  const iso = (stamp: number) => new Date(stamp).toISOString()
  return {
    symbol: metadata.symbol ?? '',
    confirmed,
    measured,
    start: iso(start),
    end: end > start ? iso(end) : '',
    count: metadata.count,
    extent: metadata.state === 'ready' && metadata.mode === 'indexed' && confirmed && Number.isSafeInteger(metadata.count) && metadata.count > 0 && exactChartStamp(metadata.first) && exactChartStamp(metadata.last)
      && (last - first) % (confirmed * 1000) === 0 ? { first, end: last + confirmed * 1000 } : null
  }
}

function normalizationHints(receipt: NormalizationReceipt, mapping: HistoryMapping) {
  const seconds = mapping.vendor === 'ninjatrader-minute' ? 60 : mapping.seconds
  const first = Date.parse(receipt.first), last = Date.parse(receipt.last)
  if (receipt.vendor !== mapping.vendor || receipt.seconds !== seconds ||
      receipt.outputTimezone !== 'UTC' || receipt.outputTimeLabel !== 'start' ||
      receipt.inputTimeLabel !== (mapping.vendor === 'ninjatrader-minute' ? 'end' : mapping.timeLabel) ||
      !receipt.originalName || !Number.isSafeInteger(receipt.count) || receipt.count < 1 || receipt.count > (mapping.vendor === 'mapped-csv' ? 2000000 : 250000) ||
      !Number.isFinite(first) || !Number.isFinite(last) || last < first ||
      !explicitIso.test(receipt.first) || !explicitIso.test(receipt.last) ||
      !/(Z|\+00:00)$/.test(receipt.first) || !/(Z|\+00:00)$/.test(receipt.last) ||
      (mapping.vendor !== 'ninjatrader-minute' && (receipt.closePolicy !== mapping.closePolicy ||
        receipt.timezone !== mapping.timezone || receipt.volumeColumn !== mapping.volumeColumn)) ||
      (mapping.vendor === 'ninjatrader-minute' && receipt.priceType !== mapping.priceType) ||
      (mapping.vendor === 'xlsx' && (receipt.sheet !== mapping.sheet || receipt.headerRow !== mapping.headerRow ||
        receipt.timestampFormat !== mapping.timestampFormat || (receipt.dateSystem !== '1900' && receipt.dateSystem !== '1904') ||
        (mapping.dateSystem && receipt.dateSystem !== mapping.dateSystem))) ||
      (mapping.vendor === 'mapped-csv' && (receipt.delimiter !== mapping.delimiter || receipt.headerRow !== mapping.headerRow ||
        receipt.timestampFormat !== mapping.timestampFormat || receipt.sourceLabel !== mapping.sourceLabel ||
        receipt.provisionalColumn !== mapping.provisionalColumn ||
        !Number.isSafeInteger(receipt.inputRows) || (receipt.inputRows ?? 0) < receipt.count || (receipt.inputRows ?? 0) > 2000000 ||
        ![receipt.outsideRangeRows, receipt.droppedLastRows, receipt.droppedMarkedRows].every(n => Number.isSafeInteger(n) && (n ?? -1) >= 0) ||
        receipt.inputRows !== receipt.count + receipt.outsideRangeRows! + receipt.droppedLastRows! + receipt.droppedMarkedRows! ||
        (mapping.rangeStart ? !receipt.rangeStart || Date.parse(receipt.rangeStart) !== Date.parse(mapping.rangeStart) : receipt.rangeStart !== null) ||
        (mapping.rangeEnd ? !receipt.rangeEnd || Date.parse(receipt.rangeEnd) !== Date.parse(mapping.rangeEnd) : receipt.rangeEnd !== null)))) return null
  const recent = Math.max(first, last - (pageLimit - 1) * seconds * 1000)
  return { symbol: mapping.symbol, confirmed: seconds, measured: seconds, start: new Date(recent).toISOString(),
    end: new Date(last + seconds * 1000).toISOString(), count: receipt.count,
    extent: exactChartStamp(receipt.first) && exactChartStamp(receipt.last) && (last - first) % (seconds * 1000) === 0 &&
      (!receipt.rangeStart || first >= Date.parse(receipt.rangeStart)) &&
      (!receipt.rangeEnd || last + seconds * 1000 <= Date.parse(receipt.rangeEnd))
      ? { first, end: last + seconds * 1000 } : null }
}

// Adjacent windows use the verified selected file's observed extent, never
// an inferred trading calendar. The manual requested-range paging remains separate.
function historyWindow(
  direction: 'earlier' | 'later', request: Request, page: ChartWindow,
  hint: ReturnType<typeof chartHints>, grant: FileGrant | null
): Request | null {
  if (!hint?.extent || !hint.confirmed || !hint.symbol || grant?.token !== request.token ||
      hint.symbol.toUpperCase() !== request.symbol.toUpperCase() ||
      page.symbol.toUpperCase() !== request.symbol.toUpperCase() ||
      hint.confirmed !== request.seconds || page.base_seconds !== request.seconds ||
      page.bucket_seconds !== (request.aggregateSeconds ?? request.seconds)) return null
  const { first, end } = hint.extent
  const pageStart = Date.parse(page.start), pageEnd = Date.parse(page.end_exclusive)
  const interval = request.seconds * 1000
  const width = Math.min(request.limit, Math.floor(2_000_000 / (page.bucket_seconds / request.seconds))) * page.bucket_seconds * 1000
  if (!exactChartStamp(page.start) || !exactChartStamp(page.end_exclusive) ||
      !Number.isSafeInteger(width) || width < interval || !Number.isFinite(pageStart) ||
      !Number.isFinite(pageEnd) || pageStart >= pageEnd ||
      pageStart < first || pageEnd > end ||
      (pageStart - first) % interval !== 0 || (pageEnd - first) % interval !== 0) return null
  const start = direction === 'earlier' ? Math.max(first, pageStart - width) : pageEnd
  const finish = direction === 'earlier' ? pageStart : Math.min(end, pageEnd + width)
  if (finish <= start) return null
  return { ...request, start: new Date(start).toISOString(), end: new Date(finish).toISOString() }
}

function readBridge(): Partial<ChartBridge> | undefined {
  return window.hermesDesktop as (typeof window.hermesDesktop & Partial<ChartBridge>) | undefined
}

export function PriceChart() {
  const native = readBridge()
  const [grant, setGrant] = useState<FileGrant | null>(null)
  const [vendor, setVendor] = useState<VendorMapping['vendor'] | ''>('')
  const [workbook, setWorkbook] = useState<WorkbookSelection | null>(null)
  const [workbookMeta, setWorkbookMeta] = useState<WorkbookMetadata | null>(null)
  const [workbookSheet, setWorkbookSheet] = useState('')
  const [workbookHeaderRow, setWorkbookHeaderRow] = useState('')
  const [manualHeaders, setManualHeaders] = useState(false)
  const [metadataNote, setMetadataNote] = useState('')
  const [timestampFormat, setTimestampFormat] = useState('')
  const [mappedCsv, setMappedCsv] = useState<MappedCsvSelection | null>(null)
  const [normalization, setNormalization] = useState<NormalizationReceipt | null>(null)
  const [savedCopy,setSavedCopy]=useState<{token:string;name:string;count:number}|null>(null)
  const [pending, setPending] = useState<{ grant: FileGrant; hint: NonNullable<ReturnType<typeof chartHints>>; normalization: NormalizationReceipt } | null>(null)
  const [hint, setHint] = useState<ReturnType<typeof chartHints>>(null)
  const [noAutomatic, setNoAutomatic] = useState(false)
  const [renderer, setRenderer] = useState<'strict' | 'observed'>('strict')
  const [style, setStyle] = useState<ChartStyle>('candles')
  const [zone, setZone] = useState<DisplayZone>('America/New_York')
  const [snapshot, setSnapshot] = useState<ChartWindow | null>(null)
  const [request, setRequest] = useState<Request | null>(null)
  const [previous, setPrevious] = useState<string[]>([])
  const [activity, setActivity] = useState<'pick' | 'load' | 'normalize' | 'normalize-mapped' | 'metadata' | 'save-copy' | null>(null)
  const [progress, setProgress] = useState<'indexing' | 'loading' | 'idle'>('idle')
  const busy = Boolean(activity)
  const replay = useChartReplay(snapshot, busy)
  const displayed = replay.data
  const [reference, setReference] = useState<{ page: ChartWindow; set: LevelSet } | null>(null)
  const referenceSet = !replay.active && reference?.page === snapshot ? reference?.set ?? null : null
  useEffect(() => { setReference(null) }, [snapshot])
  const [error, setError] = useState<Failure['error'] | null>(null)
  const active = useRef(0)
  const savingCopy=useRef(false)
  const managed = useRef<string | null>(null)
  const pendingToken = useRef<string | null>(null)
  const workbookToken = useRef<string | null>(null)
  const mappedCsvToken = useRef<string | null>(null)
  const releaseManaged = useCallback((token: string | null) => {
    if (token) void native?.ponoChartRelease?.(token).catch(() => {})
    if (managed.current === token) managed.current = null
    if (pendingToken.current === token) pendingToken.current = null
    if (workbookToken.current === token) workbookToken.current = null
    if (mappedCsvToken.current === token) mappedCsvToken.current = null
  }, [native])

  useEffect(() => {
    const stopProgress = native?.onPonoChartProgress?.(setProgress)
    const off = native?.onPonoChartInvalidated?.(() => {
      active.current++
      releaseManaged(managed.current)
      releaseManaged(pendingToken.current)
      releaseManaged(workbookToken.current)
      releaseManaged(mappedCsvToken.current)
      setMappedCsv(null)
      setWorkbook(null)
      setWorkbookMeta(null)
      setWorkbookSheet('')
      setWorkbookHeaderRow('')
      setManualHeaders(false)
      setMetadataNote('')
      setPending(null)
      setNormalization(null)
      setGrant(null)
      setHint(null)
      setNoAutomatic(false)
      setSnapshot(null)
      setRequest(null)
      setPrevious([])
      setSavedCopy(null)
      setError(savingCopy.current?{code:'save-scope-changed',message:'Workspace changed during Save As. If you selected a destination, check it before retrying; a completed copy remains there.'}:null)
      savingCopy.current=false
      setActivity(null)
      setProgress('idle')
    })
    return () => {
      stopProgress?.()
      off?.()
      active.current++
      releaseManaged(managed.current)
      releaseManaged(pendingToken.current)
      releaseManaged(workbookToken.current)
      releaseManaged(mappedCsvToken.current)
      void native?.ponoChartCancel?.().catch(() => {})
    }
  }, [native, releaseManaged])

  async function choose(reload = false) {
    if (busy || !native?.ponoChartPick) return
    const current = ++active.current
    setActivity('pick')
    setError(null)
    try {
      const response =
        reload && grant && native.ponoChartReload
          ? await native.ponoChartReload({ token: grant.token })
          : await native.ponoChartPick()
      if (current !== active.current) return
      if (response.ok) {
        if (managed.current !== response.selection.token) {
          releaseManaged(managed.current)
          setNormalization(null)
        }
        releaseManaged(pendingToken.current)
        setPending(null)
        setSnapshot(null)
        setRequest(null)
        setPrevious([])
        let inspected: ReturnType<typeof chartHints> = null
        if (native.ponoChartInspect) {
          setActivity('load')
          setProgress('indexing')
          try {
            const metadata = await native.ponoChartInspect({ token: response.selection.token })
            if (current !== active.current) return
            if (metadata.ok) inspected = chartHints(metadata.result)
            else if (metadata.error.code !== 'cancelled') setError(metadata.error)
          } catch {
            if (current !== active.current) return
          }
        }
        setGrant(response.selection)
        setHint(inspected)
        setNoAutomatic(Boolean(native.ponoChartInspect && !(inspected?.confirmed && inspected.symbol)))
        if (inspected?.confirmed && inspected.symbol && inspected.end) {
          void load(
            {
              token: response.selection.token,
              symbol: inspected.symbol,
              source: 'Local file',
              start: inspected.start,
              end: inspected.end,
              seconds: inspected.confirmed,
              limit: pageLimit,
              indicators: defaultIndicators
            },
            []
          )
        }
      } else if (response.error.code !== 'cancelled') setError(response.error)
    } catch {
      if (current === active.current) setError({ code: 'unavailable', message: 'Could not open the local chart file.' })
    } finally {
      if (current === active.current) {
        setActivity(null)
        setProgress('idle')
      }
    }
  }

  function resetWorkbookLabels() {
    setWorkbookMeta(null)
    setWorkbookSheet('')
    setWorkbookHeaderRow('')
    setManualHeaders(false)
    setMetadataNote('')
    setTimestampFormat('')
  }

  function clearWorkbook() {
    releaseManaged(workbookToken.current)
    setWorkbook(null)
    resetWorkbookLabels()
  }

  function validWorkbookMeta(value: WorkbookMetadata) {
    const labels = (items: unknown, max: number): items is string[] =>
      Array.isArray(items) && items.length > 0 && items.length <= 128 &&
      items.every(item => typeof item === 'string' && item.length > 0 && item.length <= max) &&
      new Set(items.map(item => item.toLowerCase())).size === items.length
    return value && labels(value.sheets, 31) && (value.dateSystem === '1900' || value.dateSystem === '1904') &&
      (value.headers === undefined || labels(value.headers, 128))
  }

  function clearMappedCsv() {
    releaseManaged(mappedCsvToken.current)
    setMappedCsv(null)
  }

  async function chooseMappedCsv() {
    if (busy || !native?.ponoChartPickMappedCsv) return
    const current = ++active.current
    setActivity('pick')
    setError(null)
    try {
      const response = await native.ponoChartPickMappedCsv()
      if (current !== active.current) {
        if (response.ok) releaseManaged(response.selection.token)
        return
      }
      if (response.ok) {
        clearWorkbook()
        releaseManaged(mappedCsvToken.current)
        mappedCsvToken.current = response.selection.token
        setMappedCsv(response.selection)
      } else if (response.error.code !== 'cancelled') setError(response.error)
    } catch {
      if (current === active.current) setError({ code: 'unavailable', message: 'Could not select the custom CSV.' })
    } finally {
      if (current === active.current) setActivity(null)
    }
  }

  async function readMappedHeaders(request: MappedCsvHeaderRequest) {
    if (busy || !native?.ponoChartMappedCsvHeaders || mappedCsv?.token !== request.csvToken) return null
    const current = ++active.current
    setActivity('metadata')
    setError(null)
    try {
      const response = await native.ponoChartMappedCsvHeaders(request)
      if (current !== active.current || !response.ok) return null
      const { headers, delimiter, headerRow } = response.metadata
      return Array.isArray(headers) && headers.length > 0 && headers.length <= 256 &&
        headers.every(label => typeof label === 'string' && label.length > 0 && label.length <= 128) &&
        delimiter === request.delimiter && headerRow === request.headerRow ? headers : null
    } catch {
      return null
    } finally {
      if (current === active.current) setActivity(null)
    }
  }

  async function chooseWorkbook() {
    if (busy || !native?.ponoChartPickWorkbook) return
    const current = ++active.current
    setActivity('pick')
    setError(null)
    try {
      const response = await native.ponoChartPickWorkbook()
      if (current !== active.current) {
        if (response.ok) releaseManaged(response.selection.token)
        return
      }
      if (response.ok) {
        clearMappedCsv()
        releaseManaged(workbookToken.current)
        workbookToken.current = response.selection.token
        setWorkbook(response.selection)
        resetWorkbookLabels()
        if (native.ponoChartWorkbookMetadata) {
          setActivity('metadata')
          try {
            const inspected = await native.ponoChartWorkbookMetadata({ workbookToken: response.selection.token })
            if (current !== active.current) return
            if (inspected.ok && validWorkbookMeta(inspected.metadata) && inspected.metadata.headers === undefined) {
              setWorkbookMeta(inspected.metadata)
            } else setMetadataNote('Workbook labels unavailable. Enter exact worksheet and headers manually.')
          } catch {
            if (current === active.current) setMetadataNote('Workbook labels unavailable. Enter exact worksheet and headers manually.')
          }
        }
      } else if (response.error.code !== 'cancelled') setError(response.error)
    } catch {
      if (current === active.current) setError({ code: 'unavailable', message: 'Could not select the local workbook.' })
    } finally {
      if (current === active.current) setActivity(null)
    }
  }

  async function lookupWorkbookHeaders() {
    if (busy || !native?.ponoChartWorkbookMetadata || !workbook || !workbookSheet) return
    const headerRow = Number(workbookHeaderRow)
    if (!Number.isSafeInteger(headerRow) || headerRow < 1 || headerRow > 1000) {
      setMetadataNote('Header lookup supports rows 1–1000. Enter exact names manually for later rows.')
      return
    }
    const current = ++active.current
    setActivity('metadata')
    setMetadataNote('')
    try {
      const response = await native.ponoChartWorkbookMetadata({ workbookToken: workbook.token, sheet: workbookSheet, headerRow })
      if (current !== active.current) return
      if (response.ok && validWorkbookMeta(response.metadata) && response.metadata.sheet === workbookSheet &&
          response.metadata.headerRow === headerRow && response.metadata.headers?.length) {
        setWorkbookMeta(response.metadata)
        setManualHeaders(false)
      } else {
        setWorkbookMeta(meta => meta && { sheets: meta.sheets, dateSystem: meta.dateSystem })
        setManualHeaders(true)
        setMetadataNote('Header lookup unavailable. Enter exact headers manually.')
      }
    } catch {
      if (current === active.current) {
        setManualHeaders(true)
        setMetadataNote('Header lookup unavailable. Enter exact headers manually.')
      }
    } finally {
      if (current === active.current) setActivity(null)
    }
  }

  function changeWorkbookRow(sheet: string, row: string) {
    setWorkbookSheet(sheet)
    setWorkbookHeaderRow(row)
    setWorkbookMeta(meta => meta && { sheets: meta.sheets, dateSystem: meta.dateSystem })
    setManualHeaders(false)
    setMetadataNote('')
  }

  function changeVendor(next: VendorMapping['vendor'] | '') {
    if (next !== 'xlsx') clearWorkbook()
    setTimestampFormat('')
    setVendor(next)
  }

  async function normalize(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !native?.ponoChartNormalize || !vendor) return
    const form = new FormData(event.currentTarget)
    const value = (key: string) => String(form.get(key) ?? '').trim()
    const symbol = value('vendor-symbol')
    let mapping: VendorMapping
    if (!symbol) {
      setError({ code: 'invalid-options', message: 'Enter the exact symbol in this vendor export.' })
      return
    }
    if (vendor !== 'ninjatrader-minute') {
      const seconds = Number(value('vendor-seconds')), timeLabel = value('vendor-time-label'), closePolicy = value('vendor-close-policy')
      const timezone = value('vendor-timezone'), volumeColumn = value('vendor-volume-column')
      if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 86400 ||
          (timeLabel !== 'start' && timeLabel !== 'end') || (closePolicy !== 'closed' && closePolicy !== 'drop-last')) {
        setError({ code: 'invalid-options', message: 'Confirm the original interval, timestamp convention and treatment of an unfinished final bar.' })
        return
      }
      const common = { symbol, seconds, timeLabel, closePolicy, ...(timezone ? { timezone } : {}), ...(volumeColumn ? { volumeColumn } : {}) }
      if (vendor === 'xlsx') {
        const sheet = value('workbook-sheet'), headerRow = Number(value('workbook-header-row'))
        const format = value('workbook-timestamp-format'), dateSystem = value('workbook-date-system')
        const timestampColumn = value('workbook-timestamp'), openColumn = value('workbook-open'),
          highColumn = value('workbook-high'), lowColumn = value('workbook-low'), closeColumn = value('workbook-close')
        const names = [timestampColumn, openColumn, highColumn, lowColumn, closeColumn, ...(volumeColumn ? [volumeColumn] : [])]
        if (!workbook || !sheet || !Number.isSafeInteger(headerRow) || headerRow < 1 || headerRow > 1048576 ||
            seconds >= 86400 || (format !== 'iso' && format !== 'excel-serial') ||
            (dateSystem && dateSystem !== '1900' && dateSystem !== '1904') ||
            (format === 'excel-serial' && (!dateSystem || !timezone)) ||
            names.some(name => !name) || new Set(names.map(name => name.toLowerCase())).size !== names.length) {
          setError({ code: 'invalid-options', message: 'Choose a workbook and confirm its exact sheet, distinct headers, date system and timezone for Excel serials.' })
          return
        }
        mapping = { vendor, ...common, workbookToken: workbook.token, sheet, headerRow, timestampFormat: format,
          ...(dateSystem === '1900' || dateSystem === '1904' ? { dateSystem } : {}),
          timestampColumn, openColumn, highColumn, lowColumn, closeColumn } as WorkbookMapping
      } else mapping = { vendor, ...common } as VendorMapping
    } else {
      const priceType = value('vendor-price-type')
      if (priceType !== 'last' && priceType !== 'bid' && priceType !== 'ask') {
        setError({ code: 'invalid-options', message: 'Choose the price type used by this NinjaTrader export.' })
        return
      }
      mapping = { vendor, symbol, priceType }
    }
    await convertHistory(mapping)
  }

  async function convertHistory(mapping: HistoryMapping) {
    if (busy || !native?.ponoChartNormalize) return
    const current = ++active.current
    setActivity(mapping.vendor === 'mapped-csv' ? 'normalize-mapped' : 'normalize')
    setError(null)
    try {
      const response = await native.ponoChartNormalize(mapping)
      if (current !== active.current) {
        if (response.ok) releaseManaged(response.selection.token)
        return
      }
      if (!response.ok) {
        if (response.error.code !== 'cancelled') setError(response.error)
        return
      }
      if (mapping.vendor === 'xlsx') clearWorkbook()
      if (mapping.vendor === 'mapped-csv') clearMappedCsv()
      // Native conversion stages a separate token. Keep the active chart and
      // its navigation until an explicit first window succeeds.
      releaseManaged(pendingToken.current)
      const preview = response.normalization && normalizationHints(response.normalization, mapping)
      if (!preview || response.selection.format !== 'csv') {
        releaseManaged(response.selection.token)
        setPending(null)
        setError({ code: 'invalid-output', message: 'The vendor history conversion returned an invalid preview.' })
        return
      }
      pendingToken.current = response.selection.token
      setPending({ grant: response.selection, hint: preview, normalization: response.normalization })
    } catch {
      if (current === active.current) setError({ code: 'unavailable', message: 'Could not convert this local vendor export.' })
    } finally {
      if (current === active.current) {
        setActivity(null)
        setProgress('idle')
      }
    }
  }

  function discardNormalization() {
    releaseManaged(pendingToken.current)
    setPending(null)
    setError(null)
  }

  async function load(next: Request, prior: string[]) {
    if (!native?.ponoChartWindow || busy) return
    const current = ++active.current
    setActivity('load')
    setProgress('loading')
    setError(null)
    try {
      const response = await native.ponoChartWindow(next)
      if (current !== active.current) return
      if (response.ok) {
        const start = Date.parse(response.result.start),
          end = Date.parse(response.result.end_exclusive)
        if (
          !Number.isFinite(start) ||
          !Number.isFinite(end) ||
          end <= start ||
          !Array.isArray(response.result.bars) ||
          response.result.bars.length > pageLimit ||
          !(response.result.bucket_seconds > 0)
        ) {
          setError({ code: 'invalid', message: 'The local reader returned an invalid chart window.' })
          return
        }
        if (pending?.grant.token === next.token) {
          releaseManaged(managed.current)
          managed.current = next.token
          pendingToken.current = null
          setGrant(pending.grant)
          setHint(pending.hint)
          setNormalization(pending.normalization)
          setNoAutomatic(false)
          setPending(null)
        }
        setSnapshot(response.result)
        setRequest(next)
        setPrevious(prior)
      } else if (response.error.code !== 'cancelled') {
        if (response.error.code === 'file-changed' && pending?.grant.token !== next.token) {
          setSnapshot(null)
          setRequest(null)
          setPrevious([])
          setHint(null)
        }
        setError(response.error)
      }
    } catch {
      if (current === active.current)
        setError({ code: 'unavailable', message: 'Could not read that local chart window.' })
    } finally {
      if (current === active.current) {
        setActivity(null)
        setProgress('idle')
      }
    }
  }

  const saveCopy=async()=>{
    if(busy||replay.active||!grant||!normalization||pending||snapshot===demo||!snapshot||!native?.ponoChartSaveCopy)return
    const current=++active.current
    savingCopy.current=true;setActivity('save-copy');setError(null);setSavedCopy(null)
    try{
      const response=await native.ponoChartSaveCopy({token:grant.token})
      if(current!==active.current)return
      if(!response.ok){if(response.error.code!=='cancelled')setError(response.error);return}
      const r=response.result
      if(r.count!==normalization.count||r.first!==normalization.first||r.last!==normalization.last||
        r.seconds!==normalization.seconds||r.vendor!==normalization.vendor||r.outputTimezone!=='UTC'||r.outputTimeLabel!=='start'||
        (r.rangeStart?Date.parse(r.rangeStart)!==Date.parse(normalization.rangeStart??''):Boolean(normalization.rangeStart))||
        (r.rangeEnd?Date.parse(r.rangeEnd)!==Date.parse(normalization.rangeEnd??''):Boolean(normalization.rangeEnd))||
        !r.name||!Number.isSafeInteger(r.bytes)||r.bytes<=0){
        setError({code:'invalid',message:'The normalized copy may have been saved, but its receipt was unexpected. Check the Save As destination before retrying.'});return
      }
      setSavedCopy({token:grant.token,name:r.name,count:r.count})
    }catch{if(current===active.current)setError({code:'unavailable',message:'The normalized history copy could not be saved.'})}
    finally{if(current===active.current){savingCopy.current=false;setActivity(null)}}
  }

  const earlierHistory = request && snapshot && !previous.length ? historyWindow('earlier', request, snapshot, hint, grant) : null
  const laterHistory = request && snapshot && !snapshot.next_start ? historyWindow('later', request, snapshot, hint, grant) : null
  const displayGrant = pending?.grant ?? grant
  const displayHint = pending?.hint ?? hint
  const displayNormalization = pending?.normalization ?? normalization
  const displayRequest = request && request.token === displayGrant?.token ? request : null
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!displayGrant || busy) return
    const form = new FormData(event.currentTarget)
    const value = (key: string) => String(form.get(key) ?? '').trim()
    const symbol = value('symbol'),
      source = value('source') || 'Local file',
      start = value('start'),
      end = value('end')
    const seconds = Number(value('seconds')),
      aggregateSeconds = value('aggregate') ? Number(value('aggregate')) : undefined
    if (!symbol || !explicitIso.test(start) || !explicitIso.test(end) || !(Date.parse(start) < Date.parse(end))) {
      setError({
        code: 'invalid',
        message: 'Enter a symbol and valid start/end timestamps with an explicit UTC offset.'
      })
      return
    }
    if (
      !Number.isSafeInteger(seconds) ||
      seconds <= 0 ||
      (aggregateSeconds !== undefined &&
        (!Number.isSafeInteger(aggregateSeconds) || aggregateSeconds < seconds || aggregateSeconds % seconds !== 0))
    ) {
      setError({
        code: 'invalid',
        message: 'Enter the original interval in seconds. An optional grouping must be a whole multiple of it.'
      })
      return
    }
    const indicators: IndicatorPeriods = {
      sma: Number(value('sma')), ema: Number(value('ema')), rsi: Number(value('rsi')), atr: Number(value('atr'))
    }
    if (Object.values(indicators).some(period => !Number.isSafeInteger(period) || period < 1 || period > pageLimit)) {
      setError({ code: 'invalid', message: 'Enter indicator periods from 1 to 360 bars.' })
      return
    }
    const withSeconds = (stamp: string) => stamp.replace(/(T\d{2}:\d{2})(Z|[+-]\d{2}:\d{2})$/, '$1:00$2')
    void load(
      {
        token: displayGrant.token,
        symbol,
        source,
        start: withSeconds(start),
        end: withSeconds(end),
        seconds,
        ...(aggregateSeconds !== undefined ? { aggregateSeconds } : {}),
        limit: pageLimit,
        indicators
      },
      []
    )
  }

  const useDemo = () => {
    if (pending) discardNormalization()
    setSnapshot(demo)
    setError(null)
    setRequest(null)
    setPrevious([])
  }
  const canPick = Boolean(native?.ponoChartPick && native.ponoChartWindow)
  const canNormalize = Boolean(native?.ponoChartNormalize && native.ponoChartWindow)

  return (
    <section className="pono-workbench-card pono-chart-card" aria-label="Chart your own data">
      <p className="pono-workbench-kicker">Local file · Not live</p>
      <h3>Chart your own data</h3>
      <p>Open a normalized local OHLC CSV or Parquet file with bar-start timestamps, import a known vendor export, or try a synthetic example. Files stay on this computer.</p>
      <div className="pono-workbench-actions">
        {canPick && (
          <button
            className={`${action} pono-workbench-primary`}
            type="button"
            disabled={busy}
            onClick={() => void choose()}
          >
            Choose chart file
          </button>
        )}
        <button className={action} type="button" disabled={busy} onClick={useDemo}>
          View synthetic chart
        </button>
        {activity === 'pick' && <span role="status">Opening the file picker…</span>}
        {activity === 'metadata' && <>
          <span role="status">Reading local file labels…</span>
          {native?.ponoChartCancel && <button className={action} type="button" onClick={() => void native.ponoChartCancel?.().catch(() => false)}>Cancel label lookup</button>}
        </>}
        {(activity === 'normalize' || activity === 'normalize-mapped') && <>
          <span role="status">{activity === 'normalize-mapped' ? 'Scanning and validating custom CSV locally. Large histories may take several minutes…' : 'Choosing or converting the local vendor history…'}</span>
          {native?.ponoChartCancel && <button className={action} type="button" onClick={() => void native.ponoChartCancel?.().catch(() => false)}>Cancel conversion</button>}
        </>}
        {activity === 'load' && (
          <>
            <span role="status">
              {progress === 'indexing'
                ? 'Preparing this file for faster chart browsing…'
                : 'Reading local chart window…'}
            </span>
            {native?.ponoChartCancel && (
              <button
                className={action}
                type="button"
                onClick={() => void native.ponoChartCancel?.().catch(() => false)}
              >
                Cancel chart load
              </button>
            )}
          </>
        )}
      </div>
      {!canPick && <p>Opening a CSV or Parquet file requires the desktop app.</p>}
      {canNormalize && native?.ponoChartPickMappedCsv && native.ponoChartMappedCsvHeaders && <MappedCsvImport
        key={mappedCsv?.token ?? 'no-csv'} selection={mappedCsv} busy={busy}
        onPick={chooseMappedCsv} onClear={clearMappedCsv} onReadHeaders={readMappedHeaders} onConvert={convertHistory} />}
      {canNormalize && (
        <details>
          <summary>{native?.ponoChartPickWorkbook ? 'Import TradingView, NinjaTrader or Excel history' : 'Import TradingView or NinjaTrader history'}</summary>
          <form className="pono-workbench-form" aria-label="Vendor history mapping" onSubmit={normalize}>
            <p>Use this mapping only for the matching original export. The app converts it locally into UTC bar starts before it can be charted. This converter accepts up to 128 MiB and 250,000 output rows. For larger data, export a normalized bar-start CSV or Parquet and use Choose chart file. Excel worksheets require exact sheet and header mapping. Unknown formats are unsupported.</p>
            <fieldset disabled={busy} className="pono-workbench-fields">
              <label>
                Vendor export <select value={vendor} onChange={event => changeVendor(event.target.value === 'tradingview' ? 'tradingview' : event.target.value === 'ninjatrader-minute' ? 'ninjatrader-minute' : event.target.value === 'xlsx' && native?.ponoChartPickWorkbook ? 'xlsx' : '')} required>
                  <option value="">Choose the original export type</option>
                  <option value="tradingview">TradingView chart CSV</option>
                  <option value="ninjatrader-minute">NinjaTrader Historical Minute TXT</option>
                  {native?.ponoChartPickWorkbook && <option value="xlsx">Excel price workbook (.xlsx)</option>}
                </select>
              </label>
              {vendor === 'xlsx' && <>
                <button className={action} type="button" onClick={() => void chooseWorkbook()}>Choose workbook</button>
                {workbook && <><p>Selected workbook: <strong>{workbook.name}</strong></p>
                  <button className={action} type="button" onClick={clearWorkbook}>Clear selected workbook</button></>}
              </>}
              {vendor && (vendor !== 'xlsx' || workbook) && <label>Export symbol <input name="vendor-symbol" placeholder="e.g. MNQH27" required maxLength={64} /></label>}
              {vendor === 'xlsx' && workbook && <>
                <label>Exact worksheet name {workbookMeta?.sheets.length ?
                  <select name="workbook-sheet" value={workbookSheet} onChange={event => changeWorkbookRow(event.target.value, workbookHeaderRow)} required>
                    <option value="">Choose worksheet</option>
                    {workbookMeta.sheets.map(name => <option key={name} value={name}>{name}</option>)}
                  </select> :
                  <input name="workbook-sheet" maxLength={31} value={workbookSheet} onChange={event => changeWorkbookRow(event.target.value, workbookHeaderRow)} required />}</label>
                <label>Header row number <input name="workbook-header-row" type="number" min={1} max={1048576} step={1} value={workbookHeaderRow}
                  onChange={event => changeWorkbookRow(workbookSheet, event.target.value)} required /></label>
                {native?.ponoChartWorkbookMetadata && <button className={action} type="button" disabled={!workbookSheet || !Number.isSafeInteger(Number(workbookHeaderRow)) || Number(workbookHeaderRow) < 1 || Number(workbookHeaderRow) > 1000} onClick={() => void lookupWorkbookHeaders()}>Read header choices</button>}
                {Number(workbookHeaderRow) > 1000 && <p>Header lookup is limited to rows 1–1000; enter exact names manually.</p>}
                {metadataNote && <p role="status">{metadataNote}</p>}
                {workbookMeta?.headers && <label><input type="checkbox" checked={manualHeaders} onChange={event => setManualHeaders(event.target.checked)} /> Enter exact headers manually</label>}
                {(['timestamp','open','high','low','close'] as const).map(field => <label key={field}>Exact {field} header {workbookMeta?.headers && !manualHeaders ?
                  <select name={'workbook-' + field} required defaultValue=""><option value="">Choose header</option>
                    {workbookMeta.headers.map(name => <option key={name} value={name}>{name}</option>)}
                  </select> : <input name={'workbook-' + field} maxLength={128} required />}</label>)}
                <label>Timestamp format <select name="workbook-timestamp-format" value={timestampFormat} onChange={event => setTimestampFormat(event.target.value)} required>
                  <option value="">Confirm timestamp format</option><option value="iso">ISO text or date cell</option><option value="excel-serial">Excel numeric date serial</option>
                </select></label>
                {workbookMeta && <p>Observed workbook date system: <strong>{workbookMeta.dateSystem}</strong>. Confirm your selection below; it is not automatically chosen.</p>}
                <label>Workbook date system <select name="workbook-date-system" required={timestampFormat === 'excel-serial'} defaultValue="">
                  <option value="">Confirm for numeric Excel serials</option><option value="1900">1900</option><option value="1904">1904</option>
                </select></label>
              </>}
              {(vendor === 'tradingview' || (vendor === 'xlsx' && workbook)) && <>
                <label>Original bar interval (seconds) <input name="vendor-seconds" type="number" min={1} max={vendor === 'xlsx' ? 86399 : 86400} step={1} required placeholder="e.g. 60 for one minute" /></label>
                <label>Original timestamp convention <select name="vendor-time-label" required defaultValue="">
                  <option value="">Confirm the original convention</option>
                  <option value="start">Bar start</option>
                  <option value="end">Bar end</option>
                </select></label>
                <label>Timezone for naive times (optional) <input name="vendor-timezone" required={vendor === 'xlsx' && timestampFormat === 'excel-serial'} maxLength={64} placeholder="e.g. America/New_York" /></label>
                <label>Final bar treatment <select name="vendor-close-policy" required defaultValue="">
                  <option value="">Confirm whether the last bar is closed</option>
                  <option value="closed">All bars confirmed closed</option>
                  <option value="drop-last">Drop last bar (may be incomplete)</option>
                </select></label>
                <label>Exact volume column (optional) {vendor === 'xlsx' && workbookMeta?.headers && !manualHeaders ?
                  <select name="vendor-volume-column" defaultValue=""><option value="">Unknown / no volume</option>
                    {workbookMeta.headers.map(name => <option key={name} value={name}>{name}</option>)}
                  </select> : <input name="vendor-volume-column" maxLength={vendor === 'xlsx' ? 128 : 64} placeholder="Leave blank if unknown" />}</label>
              </>}
              {vendor === 'ninjatrader-minute' && <label>Export price type <select name="vendor-price-type" required defaultValue="">
                  <option value="">Choose the exported price type</option>
                  <option value="last">Last</option>
                  <option value="bid">Bid</option>
                  <option value="ask">Ask</option>
              </select></label>}
            </fieldset>
            {vendor === 'tradingview' && <p>Use the actual interval and start/end convention of your export. An IANA timezone is needed for timestamps lacking explicit offsets; ambiguous daylight-saving times require explicit offsets. Leave volume blank if its source column is unknown.</p>}
            {vendor === 'xlsx' && <p>Choose one worksheet containing a single instrument. Choose the observed worksheet, specify its header row, then explicitly map header choices or type exact names. No guessed fields. Confirm date system for numeric serials and IANA timezone for naive times. Formulas in mapped fields and macro/external-link workbooks are unsupported. Original workbook stays read-only.</p>}
            {vendor === 'ninjatrader-minute' && <p>NinjaTrader Historical Minute TXT uses fixed 60-second bars stamped at the UTC bar end. The app subtracts one minute before charting. Choose the price type used for this export.</p>}
            <button className={action} type="submit" disabled={busy || !vendor || (vendor === 'xlsx' && !workbook)}>{vendor === 'xlsx' ? 'Convert selected workbook' : 'Choose vendor file and convert'}</button>
          </form>
        </details>
      )}
      {!pending && normalization && grant && snapshot && snapshot!==demo && !replay.active && native?.ponoChartSaveCopy && (
        <section className="pono-workbench-results" aria-label="Save normalized history">
          <h4>Save normalized copy for Research</h4>
          <p>{normalization.count.toLocaleString('en-US')} closed source bars · {normalization.seconds}s · UTC bar starts · {normalization.rangeStart
            ? 'Only the explicitly mapped import range, not the original complete export.' : 'All bars admitted by the original conversion, not just this visible chart page.'} Any omitted provisional bars stay omitted.</p>
          <p>Source: {normalization.sourceLabel??normalization.originalName} · First {normalization.first} · Last {normalization.last}. {normalization.priceType&&'Price type: '+normalization.priceType+'.'} </p>
          <p>Choose a new local CSV filename. The original file is not changed, and existing files are never overwritten. Then select this saved CSV in Research → Compare two price series.</p>
          <button type="button" className={action} disabled={busy} onClick={()=>void saveCopy()}>Save normalized copy…</button>
          {activity==='save-copy'&&<><span role="status">Choosing destination or saving locally…</span><button type="button" className={action} onClick={()=>void native.ponoChartCancel?.()}>Cancel save</button></>}
          {savedCopy?.token===grant.token&&<p role="status">Saved {savedCopy.name} · {savedCopy.count.toLocaleString('en-US')} normalized bars.</p>}
        </section>
      )}
      {pending && (
        <section className="pono-workbench-form" aria-label="Vendor normalization preview">
          <h4>Review converted history</h4>
          <p><strong>{pending.normalization.originalName}</strong> · {pending.normalization.vendor === 'tradingview' ? 'TradingView chart CSV' : pending.normalization.vendor === 'xlsx' ? 'Excel price workbook' : pending.normalization.vendor === 'mapped-csv' ? 'Custom mapped CSV' : 'NinjaTrader Historical Minute TXT'}</p>
          {pending.normalization.vendor === 'xlsx' && <p>Worksheet: {pending.normalization.sheet} · Header row {pending.normalization.headerRow} · Excel date system {pending.normalization.dateSystem} · {pending.normalization.timestampFormat}</p>}
          {pending.normalization.vendor === 'mapped-csv' && <>
            <p>Validated {pending.normalization.inputRows} input rows · {pending.normalization.outsideRangeRows} outside range · {(pending.normalization.droppedLastRows ?? 0) + (pending.normalization.droppedMarkedRows ?? 0)} explicitly dropped.</p>
            <p>Source label: {pending.normalization.sourceLabel}{pending.normalization.rangeStart && ` · Requested bar-start range ${pending.normalization.rangeStart} to ${pending.normalization.rangeEnd} (exclusive)`}</p>
          </>}
          <p>{pending.normalization.count} normalized bars · {pending.normalization.seconds}s interval · original bar {pending.normalization.inputTimeLabel} → UTC bar starts.</p>
          <p>First: {pending.normalization.first} · Last: {pending.normalization.last} (normalized UTC starts).</p>
          <p>{pending.normalization.closePolicy === 'drop-last' ? 'Last bar omitted.' : pending.normalization.closePolicy === 'closed' ? 'All bars declared closed.' : pending.normalization.closePolicy === 'drop-marked' ? 'Explicitly marked provisional bars omitted.' : `Price type: ${pending.normalization.priceType}.`}
            {pending.normalization.timezone && ` Naive timestamps: ${pending.normalization.timezone}.`}{pending.normalization.volumeColumn && ` Volume: ${pending.normalization.volumeColumn}.`}
          </p>
          <p>The converted copy is temporary and read-only; the chart request below is prefilled with the most recent available interval (up to 360 wall-clock slots). Review it and choose Load chart window. Your working chart stays open until the new chart loads successfully. Repeat conversion to incorporate changes to the original export.</p>
          <button className={action} type="button" disabled={busy} onClick={discardNormalization}>Discard converted history</button>
        </section>
      )}
      {displayGrant && (canPick || canNormalize) && (
        <form key={displayGrant.token} className="pono-workbench-form" aria-label="Chart window" onSubmit={submit}>
          <p>
            <strong>{displayGrant.name}</strong> · {displayGrant.format.toUpperCase()} · normalized OHLC file with bar-start
            timestamps
          </p>
          {displayHint && (
            <p>
              Found {displayHint.count} bars.{' '}
              {displayHint.confirmed
                ? `Confirmed file interval: ${displayHint.confirmed}s.`
                : displayHint.measured
                  ? `Smallest observed spacing: ${displayHint.measured}s. Confirm the actual interval the file was exported with.`
                  : 'The bar interval could not be identified.'}
            </p>
          )}
          {!pending && noAutomatic && (
            <p>
              Confirm the symbol and original bar interval, then load the suggested recent range or choose your own.
            </p>
          )}
          <div className="pono-workbench-fields">
            <label>
              Chart symbol{' '}
              <input
                name="symbol"
                readOnly={Boolean(displayNormalization)}
                defaultValue={displayRequest?.symbol ?? displayHint?.symbol ?? ''}
                required
                maxLength={64}
                placeholder="e.g. MNQH27"
              />
            </label>
            <label>
              Source label (optional) <input name="source" maxLength={128} defaultValue={displayRequest?.source ?? (displayNormalization ? displayNormalization.vendor === 'tradingview' ? 'TradingView chart CSV' : displayNormalization.vendor === 'xlsx' ? 'Excel price workbook' : displayNormalization.vendor === 'mapped-csv' ? displayNormalization.sourceLabel ?? 'Custom mapped CSV' : `NinjaTrader Historical Minute (${displayNormalization.priceType})` : '')} placeholder="Label this file's source" />
            </label>
            <label>
              File bar interval (seconds){' '}
              <input
                name="seconds"
                readOnly={Boolean(displayNormalization)}
                required
                type="number"
                inputMode="numeric"
                min={1}
                max={86400}
                step={1}
                defaultValue={displayRequest?.seconds ?? displayHint?.confirmed ?? ''}
              />
            </label>
            <label>
              Group into seconds (optional){' '}
              <input
                name="aggregate"
                type="number"
                inputMode="numeric"
                min={1}
                max={604800}
                step={1}
                defaultValue={displayRequest?.aggregateSeconds ?? ''}
                placeholder="No grouping"
              />
            </label>
            <label>
              Start (inclusive, with offset){' '}
              <input name="start" defaultValue={displayRequest?.start ?? displayHint?.start ?? ''} required placeholder="2026-12-21T09:30:00-05:00" />
            </label>
            <label>
              End (exclusive, with offset){' '}
              <input name="end" defaultValue={displayRequest?.end ?? displayHint?.end ?? ''} required placeholder="2026-12-21T16:00:00-05:00" />
            </label>
            <label>SMA period <input name="sma" type="number" min={1} max={pageLimit} step={1} required defaultValue={displayRequest?.indicators?.sma ?? defaultIndicators.sma} /></label>
            <label>EMA period <input name="ema" type="number" min={1} max={pageLimit} step={1} required defaultValue={displayRequest?.indicators?.ema ?? defaultIndicators.ema} /></label>
            <label>RSI period <input name="rsi" type="number" min={1} max={pageLimit} step={1} required defaultValue={displayRequest?.indicators?.rsi ?? defaultIndicators.rsi} /></label>
            <label>ATR period <input name="atr" type="number" min={1} max={pageLimit} step={1} required defaultValue={displayRequest?.indicators?.atr ?? defaultIndicators.atr} /></label>
          </div>
          <p>Indicators are calculated locally over the loaded page; incomplete or absent bars reset the warm-up. EMA uses an SMA seed, not a claim of Pine parity. Choose periods and reload to recalculate.</p>
          <p>
            Use an explicit offset such as −05:00 in Eastern Standard Time or Z for UTC. Chart labels default to New
            York time. Grouping does not fill missing bars.
          </p>
          <div className="pono-workbench-actions">
            <button className={`${action} pono-workbench-primary`} type="submit" disabled={busy}>
              Load chart window
            </button>
            {error?.code === 'file-changed' && !displayNormalization && native?.ponoChartReload && (
              <button className={action} type="button" disabled={busy} onClick={() => void choose(true)}>
                Reload changed file
              </button>
            )}
          </div>
        </form>
      )}
      {error && <p role="alert">{error.message}</p>}
      {snapshot && displayed && (
        <>
          <div className="pono-chart-provenance">
            <strong>
              {displayed.symbol} · {displayed.source}
            </strong>
            <span>
              {displayed.bucket_seconds}s bars
              {displayed.bucket_seconds !== displayed.base_seconds ? ` from ${displayed.base_seconds}s input` : ''} ·{' '}
              {snapshot === demo ? 'Fictional prices' : grant?.name}
            </span>
            <span>
              {displayed.coverage.observed_count} of {displayed.coverage.expected_count} expected input slots observed ·{' '}
              {displayed.coverage.missing_count} absent (may include breaks)
            </span>
          </div>
          <p>
            {replay.active ? "Revealed window:" : "Page window:"} {pageTime.format(new Date(displayed.start))} to{' '}
            {pageTime.format(new Date(displayed.end_exclusive))} (end excluded).
          </p>
          {request?.indicators && !displayed.indicators && <p role="status">Indicator results unavailable in this chart response.</p>}
          <div className="pono-workbench-actions pono-chart-toolbar" aria-label="Historical page replay">
            {!replay.active ? <button type="button" className={action} disabled={busy || !replay.available} onClick={replay.start}>Start page replay</button> : <>
              <button type="button" className={action} disabled={busy || replay.active.count <= 1} onClick={() => replay.step(-1)}>Previous bar</button>
              <button type="button" className={action} disabled={busy || replay.active.count >= snapshot.bars.length} onClick={() => replay.step(1)}>Next bar</button>
              <button type="button" className={action} disabled={busy || replay.active.count >= snapshot.bars.length} onClick={replay.toggle}>{replay.active.playing ? 'Pause replay' : 'Play replay'}</button>
              <label>Replay speed <select value={replay.active.delay} onChange={event => replay.speed(Number(event.target.value))}>
                <option value={1600}>Slow</option><option value={800}>Normal</option><option value={250}>Fast</option>
              </select></label>
              <button type="button" className={action} onClick={replay.reset}>Reset replay</button>
              <button type="button" className={action} onClick={replay.exit}>Exit replay (show full page)</button>
            </>}
          </div>
          {replay.active && <p role="status">Page-local study playback: {replay.active.count} revealed bars. Advances to the next recorded candle, preserving timestamps and gaps. Coverage and studies reflect only the revealed prefix. Drawings and viewport reset when stepping. No simulated trades or fills.</p>}
          {replay.active ? <p>Reference price levels are hidden during replay to prevent future price leakage.</p> : <ChartLevels
            data={snapshot} applied={referenceSet}
            onApply={set => setReference(set ? {page: snapshot, set} : null)} />}
          {displayed.bars.length > 0 && <div className="pono-workbench-actions pono-chart-toolbar" aria-label="Chart time spacing">
            <button type="button" className={action} aria-pressed={renderer === 'strict'} onClick={() => setRenderer('strict')}>Strict-time chart</button>
            <button type="button" className={action} aria-pressed={renderer === 'observed'} onClick={() => setRenderer('observed')}>Observed bars (gaps compressed)</button>
          </div>}
          {displayed.bars.length ? renderer === 'observed' ? (
            <ObservedChart key={replay.active ? displayed.end_exclusive : "full-page"} data={displayed} zone={zone} setZone={setZone} referenceLevels={referenceSet?.levels} />
          ) : (
            <PriceChartPlot
              key={`${replay.active ? "replay" : "full"}:${displayed.symbol}:${displayed.start}:${displayed.end_exclusive}:${displayed.bucket_seconds}:${displayed.source}`}
              data={displayed}
              referenceLevels={referenceSet?.levels}
              replaying={!!replay.active}
              style={style}
              setStyle={setStyle}
              zone={zone}
              setZone={setZone}
            />
          ) : (
            <p role="status">No bars in this page. Check the requested range or try the next page.</p>
          )}
          {request && (
            <div className="pono-workbench-actions" aria-label="Chart pages">
              <button
                className={action}
                type="button"
                disabled={busy || !!replay.active || !previous.length}
                onClick={() => void load({ ...request, start: previous[previous.length - 1] }, previous.slice(0, -1))}
              >
                Earlier page
              </button>
              <button
                className={action}
                type="button"
                disabled={busy || !!replay.active || !snapshot.next_start}
                onClick={() => {
                  if (snapshot.next_start)
                    void load({ ...request, start: snapshot.next_start }, [...previous, request.start])
                }}
              >
                Later page
              </button>
            </div>
          )}
          {request && hint?.extent && (
            <div className="pono-workbench-actions" aria-label="Selected file history">
              <span>Browse earlier or later history in the selected file, one bounded window at a time. This does not change your entered date range.</span>
              <button type="button" className={action} disabled={busy || !!replay.active || !earlierHistory}
                onClick={() => earlierHistory && !replay.active && void load(earlierHistory, [])}>Earlier history</button>
              <button type="button" className={action} disabled={busy || !!replay.active || !laterHistory}
                onClick={() => laterHistory && !replay.active && void load(laterHistory, [])}>Later history</button>
            </div>
          )}
        </>
      )}
    </section>
  )
}
