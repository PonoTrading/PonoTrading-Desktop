type Row = Record<string, unknown>
type EquityPoint = [utcClose: string, netEquity: string, realizedDrawdown: string]
type TradeGroup = Row & { equity: EquityPoint[] }
const decimal = /^-?\d{1,64}(?:\.\d{1,8})?$/
const date = /^\d{4}-\d{2}-\d{2}$/
export function ledgerDate(value: unknown): value is string {
  if (typeof value !== 'string' || !date.test(value) || value.startsWith('0000-')) return false
  const ms = Date.parse(value + 'T00:00:00Z')
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(value + 'T')
}
const stamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}\+00:00$/
const count = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const numberString = (v: unknown): v is string => typeof v === 'string' && decimal.test(v)
const label = (v: unknown, max: number) => typeof v === 'string' && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v)
const currency = (v: unknown) => typeof v === 'string' && /^[A-Z]{3}$/.test(v)
const identityKey = (v: unknown): v is string => typeof v === 'string' &&
  /^(?:unknown|nt8:[A-Za-z0-9][A-Za-z0-9_.:-]{0,79})?$/.test(v)
const object = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v)
const fields = (keys: string[], row: Row) => Object.fromEntries(keys.map(key => [key, row[key]]))

export function analyticsWire(kind: string, result: Row): Row | null {
  if (result.version !== 1) return null
  if (kind === 'trade') {
    const rows = result.groups
    if (result.mode !== 'trade' || !Array.isArray(rows) || rows.length > 200) return null
    const decimalKeys = ['win_rate', 'gross_pnl', 'fees', 'net_pnl', 'gross_expectancy', 'net_expectancy']
    const countKeys = ['count', 'wins', 'losses', 'breakeven', 'equity_point_count']
    const groups: TradeGroup[] = []
    for (const row of rows) {
      if (!object(row) || !currency(row.currency) || !label(row.account, 120) || !identityKey(row.identity) ||
          !decimalKeys.every(key => numberString(row[key])) || !countKeys.every(key => count(row[key])) ||
          !(row.profit_factor === null || numberString(row.profit_factor)) ||
          !Array.isArray(row.equity) || row.equity.length > 100 ||
          (row.identity === 'unknown' ? row.max_drawdown !== null || row.equity_point_count !== 0 || row.equity.length !== 0 : !numberString(row.max_drawdown))) return null
      const equity: EquityPoint[] = []
      for (const point of row.equity) {
        if (!Array.isArray(point) || point.length !== 3 || typeof point[0] !== 'string' ||
            !stamp.test(point[0]) || !numberString(point[1]) || !numberString(point[2])) return null
        equity.push([point[0], point[1], point[2]])
      }
      groups.push({ ...fields(['account', 'currency', 'identity', 'profit_factor', 'max_drawdown', ...decimalKeys, ...countKeys], row), equity })
    }
    return { version: 1, mode: 'trade', groups }
  }
  if (result.mode !== 'ledger') return null
  const output: Row = { version: 1, mode: 'ledger' }
  if (Object.hasOwn(result, 'date_range')) {
    const range = result.date_range
    if (!object(range)) return null
    const { start, end } = range
    if ((start !== null && !ledgerDate(start)) || (end !== null && !ledgerDate(end)) ||
        (start === null && end === null) || (typeof start === 'string' && typeof end === 'string' && start > end)) return null
    output.date_range = { start, end }
  }
  for (const key of ['totals', 'by_date', 'by_category']) {
    const list = result[key]
    if (!Array.isArray(list) || list.length > 1000) return null
    const rows: Row[] = []
    for (const row of list) {
      if (!object(row) || !currency(row.currency) || !count(row.count) ||
          !['income', 'expenses', 'net'].every(k => numberString(row[k])) ||
          (key === 'by_date' && (typeof row.label !== 'string' || !date.test(row.label))) ||
          (key === 'by_category' && !label(row.label, 80))) return null
      rows.push(fields(['currency', 'count', 'income', 'expenses', 'net', ...(key === 'totals' ? [] : ['label'])], row))
    }
    output[key] = rows
  }
  return output
}

const monthPattern = /^\d{4}-(?:0[1-9]|1[0-2])$/
export function calendarArgs(raw: unknown) {
  if (!object(raw) || typeof raw.month !== 'string' || !monthPattern.test(raw.month) ||
      (raw.basis !== 'UTC' && raw.basis !== 'ET')) return null
  const { month, basis, day, account, currency: unit, offset, identity = '' } = raw
  if (day === undefined) {
    if (Object.keys(raw).some(key => !['month', 'basis'].includes(key))) return null
    return { month, basis }
  }
  if (Object.keys(raw).some(key => !['month', 'basis', 'day', 'account', 'currency', 'offset', 'identity'].includes(key)) ||
      !ledgerDate(day) || !day.startsWith(month + '-') || typeof account !== 'string' || !label(account, 120) ||
      !identityKey(identity) || typeof unit !== 'string' || !currency(unit) || typeof offset !== 'number' || !count(offset) || offset > 0x7fffffff) return null
  return { month, basis, day, account, currency: unit, offset, identity }
}

function calendarTotals(value: unknown): Row | null {
  if (!object(value) || !count(value.count) || !['gross', 'fees', 'net'].every(k => numberString(value[k]))) return null
  return fields(['count', 'gross', 'fees', 'net'], value)
}

export function calendarWire(raw: Row, args: NonNullable<ReturnType<typeof calendarArgs>>): Row | null {
  if (raw.version !== 1 || raw.mode !== 'journal-calendar' || raw.month !== args.month || raw.basis !== args.basis) return null
  const result = fields(['version', 'mode', 'month', 'basis'], raw)
  if (args.day !== undefined) {
    if (raw.day !== args.day || raw.account !== args.account || raw.currency !== args.currency ||
        raw.identity !== args.identity || raw.offset !== args.offset || typeof raw.has_more !== 'boolean' ||
        !Array.isArray(raw.trades) || raw.trades.length > 25) return null
    const totals = calendarTotals(raw.totals)
    if (!totals) return null
    const trades: Row[] = []
    for (const row of raw.trades) {
      if (!object(row) || typeof row.timestamp !== 'string' || !stamp.test(row.timestamp) ||
          !label(row.symbol, 120) || !['long', 'short'].includes(String(row.side)) ||
          typeof row.notes !== 'string' || row.notes.length > 4000 ||
          !['quantity', 'gross', 'fees', 'net'].every(k => numberString(row[k]))) return null
      trades.push(fields(['timestamp', 'symbol', 'side', 'quantity', 'gross', 'fees', 'net', 'notes'], row))
    }
    return { ...result, ...fields(['day', 'account', 'currency', 'identity', 'offset', 'has_more'], raw), totals, trades }
  }
  if (!Array.isArray(raw.groups) || raw.groups.length > 100) return null
  const groups: Row[] = []
  for (const group of raw.groups) {
    if (!object(group) || !label(group.account, 120) || !currency(group.currency) || !identityKey(group.identity) ||
        !Array.isArray(group.days) || group.days.length > 31) return null
    const totals = calendarTotals(group.totals)
    if (!totals) return null
    const days: Row[] = []
    for (const day of group.days) {
      if (!object(day) || !ledgerDate(day.day) || !day.day.startsWith(args.month + '-')) return null
      const dayTotals = calendarTotals(day)
      if (!dayTotals) return null
      days.push({ day: day.day, ...dayTotals })
    }
    groups.push({ account: group.account, currency: group.currency, identity: group.identity, totals, days })
  }
  return { ...result, groups }
}
