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
const object = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v)
const fields = (keys: string[], row: Row) => Object.fromEntries(keys.map(key => [key, row[key]]))

export function analyticsWire(kind: string, result: Row): Row | null {
  if (result.version !== 1) return null
  if (kind === 'trade') {
    const rows = result.groups
    if (result.mode !== 'trade' || !Array.isArray(rows) || rows.length > 200) return null
    const decimalKeys = ['win_rate', 'gross_pnl', 'fees', 'net_pnl', 'gross_expectancy', 'net_expectancy', 'max_drawdown']
    const countKeys = ['count', 'wins', 'losses', 'breakeven', 'equity_point_count']
    const groups: TradeGroup[] = []
    for (const row of rows) {
      if (!object(row) || !currency(row.currency) || !label(row.account, 120) ||
          !decimalKeys.every(key => numberString(row[key])) || !countKeys.every(key => count(row[key])) ||
          !(row.profit_factor === null || numberString(row.profit_factor)) ||
          !Array.isArray(row.equity) || row.equity.length > 100) return null
      const equity: EquityPoint[] = []
      for (const point of row.equity) {
        if (!Array.isArray(point) || point.length !== 3 || typeof point[0] !== 'string' ||
            !stamp.test(point[0]) || !numberString(point[1]) || !numberString(point[2])) return null
        equity.push([point[0], point[1], point[2]])
      }
      groups.push({ ...fields(['account', 'currency', 'profit_factor', ...decimalKeys, ...countKeys], row), equity })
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
