/**
 * Main process only. Never import this module in the renderer, gateway, or agent.
 * The caller owns a single transient instance; no secret storage or token exchange.
 */
const origin = 'https://ponotrading.com'
const apiRoot = '/api/fundedflow/agent/v1'
const routes = { me: '/me', journal: '/journal/calendar', expenses: '/ledger/entries' } as const
const pageSize = 100
const maxPages = 8
const maxWindowDays = 92
const maxBytes = 1024 * 1024
const dayMs = 86_400_000
const minuteMs = 60_000
const validToken = /^ffa_[A-Za-z0-9_-]{43}$/
const datePattern = /^\d{4}-\d{2}-\d{2}$/
const validCursor = /^(?:[A-Za-z0-9_-]{1,2048}|journal-day:\d{4}-\d{2}-\d{2})$/
const currentApiMajor = '1'

export type FundedFlowView = 'journal' | 'expenses'
type DateWindow = { from: string; to: string }
type Active = { token: string; expiresAt: string }
type FailureCode = 'not_connected' | 'busy' | 'bad_key' | 'read_only_key_required' |
  'unauthorized' | 'forbidden' | 'rate_limited' | 'bad_response' | 'unavailable' |
  'invalid_window' | 'incomplete' | 'cancelled'
type ErrorReply = { ok: false; error: { code: FailureCode; message: string; retryAfterSeconds?: number } }
type Result<T> = ErrorReply | { ok: true; result: T }
type ActiveStatus = { connected: boolean; expiresAt: string | null; storage: 'memory' }
type JournalRow = { date: string; dayCount: number; realizedPnl: string }
type ExpenseRow = { date: string; amount: string; category: string; businessKey: string }
type Snapshot = {
  source: 'FundedFlow'; view: FundedFlowView; mode: 'owner_read_only'; from: string; to: string
  fetchedAt: string; pagesRead: number; rows: JournalRow[] | ExpenseRow[]
  currency: null; currencyNote: string
}
type Dependencies = { request?: typeof fetch; now?: () => number }
type JsonRecord = Record<string, unknown>
type Issue = ErrorReply['error']

const messages: Record<FailureCode, string> = {
  not_connected: 'Connect with a dedicated FundedFlow read-only key first.',
  busy: 'A FundedFlow request is already in progress.',
  bad_key: 'Enter a dedicated FundedFlow agent key in the connection dialog.',
  read_only_key_required: 'Create a separate FundedFlow key with only Read enabled and write opt-ins off.',
  unauthorized: 'FundedFlow rejected this key. Reconnect with a current read-only key.',
  forbidden: 'FundedFlow has not authorized this read. Check the key and access settings.',
  rate_limited: 'FundedFlow read limit reached. Wait before trying again.',
  bad_response: 'FundedFlow returned an unexpected response. No results were shown.',
  unavailable: 'FundedFlow was not reachable. No records were retrieved.',
  invalid_window: 'Choose real dates for a range of up to 92 days.',
  incomplete: 'The selected records could not be fully verified in this request. No totals were calculated.',
  cancelled: 'FundedFlow disconnected or the current read was cancelled.',
}

class ConnectorIssue extends Error {
  readonly info: Issue
  constructor(code: FailureCode, wait?: number) {
    super(messages[code])
    this.info = { code, message: messages[code], ...(wait === undefined ? {} : { retryAfterSeconds: wait }) }
  }
}

function fail(code: FailureCode, wait?: number): never { throw new ConnectorIssue(code, wait) }
function failure(error: unknown): ErrorReply {
  return { ok: false, error: error instanceof ConnectorIssue ? error.info : { code: 'unavailable', message: messages.unavailable } }
}
function jsonObject(value: unknown): JsonRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('bad_response')
  return value as JsonRecord
}
function parseDay(value: unknown): string | null {
  if (typeof value !== 'string' || !datePattern.test(value)) return null
  const t = Date.parse(value)
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === value ? value : null
}
function requireWindow(input: unknown): DateWindow {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('invalid_window')
  const record = input as JsonRecord
  const from = parseDay(record.from), to = parseDay(record.to)
  if (!from || !to || from > to || (Date.parse(to) - Date.parse(from)) / dayMs >= maxWindowDays) fail('invalid_window')
  return { from, to }
}
function safeLabel(value: unknown, fallback: string): string {
  if (typeof value !== 'string' || /ffa_/i.test(value)) return fallback
  return /^[\p{L}\p{N}][\p{L}\p{N} _/-]{0,47}$/u.test(value) ? value : fallback
}
function decimal(value: unknown): string {
  if (typeof value !== 'string' && typeof value !== 'number') fail('bad_response')
  const out = String(value)
  if (!/^-?\d{1,13}(?:\.\d{1,2})?$/.test(out)) fail('bad_response')
  const [whole, fraction = ''] = out.split('.')
  return whole + '.' + fraction.padEnd(2, '0')
}
function retryTime(value: string | null, now: number): number {
  if (!value) return 60
  const seconds = /^\d{1,7}$/.test(value) ? Number(value) : Math.ceil((Date.parse(value) - now) / 1000)
  return Number.isFinite(seconds) ? Math.max(1, Math.min(seconds, 86_400)) : 60
}
async function bodyJson(response: Response): Promise<JsonRecord> {
  if (response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') fail('bad_response')
  const length = response.headers.get('Content-Length')
  if (length && (Number(length) > maxBytes || !/^\d+$/.test(length))) fail('bad_response')
  const reader = response.body?.getReader()
  if (!reader) fail('bad_response')
  const decode = new TextDecoder('utf-8', { fatal: true })
  let text = '', bytes = 0
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      bytes += part.value.byteLength
      if (bytes > maxBytes) fail('bad_response')
      text += decode.decode(part.value, { stream: true })
    }
    text += decode.decode()
    return jsonObject(JSON.parse(text))
  } catch {
    fail('bad_response')
  } finally {
    void reader.cancel().catch(() => undefined)
  }
}

export function createFundedFlowReader({ request = fetch, now = Date.now }: Dependencies = {}) {
  let active: Active | null = null
  let operation: AbortController | null = null
  let waitsUntil = 0
  let recent: number[] = []
  let countedDay = '', dayCount = 0
  function assertCurrent(controller: AbortController): void {
    if (operation !== controller || controller.signal.aborted) fail('cancelled')
  }
  function rateLimit(): void {
    const time = now(), today = new Date(time).toISOString().slice(0, 10)
    if (countedDay !== today) { countedDay = today; dayCount = 0 }
    recent = recent.filter((stamp) => stamp > time - minuteMs)
    const nextDay = Date.parse(today) + dayMs
    const localLimit = dayCount >= 1000 ? nextDay : recent.length >= 20 ? recent[0] + minuteMs : 0
    const deadline = Math.max(waitsUntil, localLimit)
    if (deadline > time) fail('rate_limited', Math.ceil((deadline - time) / 1000))
    recent.push(time)
    dayCount += 1
  }
  async function get(kind: keyof typeof routes, token: string, owner: AbortController, params?: URLSearchParams) {
    assertCurrent(owner)
    rateLimit()
    // Calling code chooses only an enum from this fixed GET root, not a URL.
    const url = new URL(apiRoot + routes[kind], origin)
    if (params) url.search = params.toString()
    let response: Response
    try {
      response = await request(url, {
        method: 'GET', redirect: 'manual', credentials: 'omit', cache: 'no-store',
        headers: { Accept: 'application/json', Authorization: 'Bearer ' + token },
        signal: AbortSignal.any([owner.signal, AbortSignal.timeout(12_000)]),
      })
    } catch {
      assertCurrent(owner)
      fail('unavailable')
    }
    assertCurrent(owner)
    if (response.redirected || (response.status >= 300 && response.status < 400)
        || (response.url && response.url !== url.href)) {
      void response.body?.cancel().catch(() => undefined)
      fail('bad_response')
    }
    if (!response.ok) {
      // Do not parse or propagate server error bodies, request metadata or credentials.
      void response.body?.cancel().catch(() => undefined)
      if (response.status === 401) fail('unauthorized')
      if (response.status === 403) fail('forbidden')
      if (response.status === 429) {
        const wait = retryTime(response.headers.get('Retry-After'), now())
        waitsUntil = now() + wait * 1000
        fail('rate_limited', wait)
      }
      fail('unavailable')
    }
    const payload = await bodyJson(response)
    assertCurrent(owner)
    if (payload.ok !== true) fail('bad_response')
    return payload
  }
  async function verify(token: string, owner: AbortController): Promise<Active> {
    const payload = await get('me', token, owner)
    if (typeof payload.apiVersion !== 'string' || payload.apiVersion.split('.')[0] !== currentApiMajor || payload.ownerScoped !== true) fail('bad_response')
    const scopes = payload.keyScopes
    const flags = jsonObject(payload.scopes)
    const optIns = jsonObject(payload.optIns)
    if (!Array.isArray(scopes) || scopes.length !== 1 || scopes[0] !== 'read'
        || flags.read !== true || Object.keys(flags).some((s) => s !== 'read' && flags[s] !== false)
        || optIns.post_imports !== false || optIns.ledger_write !== false
        || Object.values(optIns).some((flag) => flag !== false)) fail('read_only_key_required')
    const parsed = typeof payload.expiresAt === 'string' ? Date.parse(payload.expiresAt) : NaN
    if (payload.status !== 'active' || !Number.isFinite(parsed) || parsed <= now()) fail('unauthorized')
    return { token, expiresAt: new Date(parsed).toISOString() }
  }
  async function onlyOne<T>(job: (owner: AbortController) => Promise<T>): Promise<Result<T>> {
    if (operation) return failure(new ConnectorIssue('busy'))
    const controller = new AbortController()
    operation = controller
    try {
      const result = await job(controller)
      assertCurrent(controller)
      return { ok: true, result }
    } catch (error) {
      if (operation !== controller || controller.signal.aborted) return failure(new ConnectorIssue('cancelled'))
      if (error instanceof ConnectorIssue && ['unauthorized', 'forbidden', 'read_only_key_required'].includes(error.info.code)) active = null
      return failure(error)
    } finally {
      if (operation === controller) operation = null
    }
  }
  function status(): ActiveStatus {
    if (active && Date.parse(active.expiresAt) <= now()) active = null
    return { connected: active !== null, expiresAt: active?.expiresAt ?? null, storage: 'memory' }
  }
  function disconnect(): ActiveStatus {
    active = null
    operation?.abort()
    operation = null
    return status()
  }
  function connect(token: unknown): Promise<Result<ActiveStatus>> {
    return onlyOne(async (owner) => {
      active = null
      if (typeof token !== 'string' || !validToken.test(token)) fail('bad_key')
      const verified = await verify(token, owner)
      assertCurrent(owner)
      active = verified
      return status()
    })
  }
  function read(view: unknown, rawWindow: unknown): Promise<Result<Snapshot>> {
    return onlyOne(async (owner) => {
      if (view !== 'journal' && view !== 'expenses') fail('invalid_window')
      const { from, to } = requireWindow(rawWindow)
      const credential = status().connected ? active : null
      if (!credential) fail('not_connected')
      const checked = await verify(credential.token, owner)
      assertCurrent(owner)
      active = checked
      const cursors = new Set<string>(), identities = new Set<string>()
      const journal: JournalRow[] = [], expenses: ExpenseRow[] = []
      let cursor: string | null = null, previousDay: string | null = null
      let complete = false, pagesRead = 0
      for (let page = 1; page <= maxPages && !complete; page++) {
        // Server calendar accepts only limit/cursor; verified descending date order and a
        // local end-of-window stop bound how much owner data is inspected. Expense filters
        // really are server-side, but we verify that each returned row honors them.
        const params = new URLSearchParams({ limit: String(pageSize) })
        if (cursor) params.set('cursor', cursor)
        if (view === 'expenses') {
          params.set('type', 'expense'); params.set('from', from); params.set('to', to)
        }
        const payload = await get(view, checked.token, owner, params)
        pagesRead = page
        if (payload.contentKind !== 'user_records'
            || payload.resource !== (view === 'journal' ? 'journal_calendar' : 'ledger_entries')
            || !Array.isArray(payload.data) || payload.data.length > pageSize) fail('bad_response')
        if (view === 'journal' && payload.complete !== true) fail('incomplete')
        let passedFrom = false
        for (const value of payload.data) {
          const row = jsonObject(value)
          const date = parseDay(view === 'journal' ? row.logDate : row.entry_date ?? row.entryDate)
          if (!date) fail('bad_response')
          if (view === 'journal') {
            if ((previousDay && date >= previousDay) || (typeof row.dayCount !== 'number')
                || !Number.isSafeInteger(row.dayCount) || row.dayCount < 1) fail('incomplete')
            previousDay = date
            if (date < from) { passedFrom = true; continue }
            if (date > to) continue
            journal.push({ date, dayCount: row.dayCount, realizedPnl: decimal(row.realizedPnl) })
          } else {
            if (row.type !== 'expense' || date < from || date > to
                || typeof row.id !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/.test(row.id)
                || identities.has(row.id)) fail('incomplete')
            identities.add(row.id)
            expenses.push({
              date, amount: decimal(row.amount), category: safeLabel(row.category, 'Uncategorized'),
              businessKey: safeLabel(row.businessKey ?? row.business_key, 'Unspecified'),
            })
          }
        }
        const next = payload.nextCursor
        if (next !== null && (typeof next !== 'string' || !validCursor.test(next) || cursors.has(next) || /ffa_/i.test(next))) fail('incomplete')
        if (next === null || passedFrom) complete = true
        else {
          if (!payload.data.length) fail('incomplete')
          cursor = next as string
          cursors.add(cursor)
        }
      }
      if (!complete) fail('incomplete')
      return {
        source: 'FundedFlow', view, mode: 'owner_read_only', from, to,
        fetchedAt: new Date(now()).toISOString(), pagesRead,
        rows: view === 'journal' ? journal : expenses,
        currency: null, currencyNote: 'FundedFlow did not guarantee a currency per row. Values were not combined.',
      }
    })
  }
  return { status, connect, read, disconnect }
}
