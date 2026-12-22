import assert from 'node:assert/strict'
import test from 'node:test'
import { createFundedFlowReader } from '../overlay/apps/desktop/electron/pono-fundedflow.ts'

const fakeKey = 'ffa_' + 'x'.repeat(43)
const now = () => Date.parse('2026-12-22T22:00:00Z')
const from = '2026-12-01', to = '2026-12-22'
const window = { from, to }
const me = {
  ok: true, ownerScoped: true, apiVersion: '1.21.0', status: 'active',
  keyScopes: ['read'], scopes: { read: true, refresh: false, fix: false, import: false, template: false, ledger: false, notes: false },
  optIns: { post_imports: false, ledger_write: false },
  expiresAt: '2027-01-22T22:00:00Z', maskedKey: fakeKey, name: fakeKey,
}
const json = (data: unknown, options?: ResponseInit) => Response.json(data, options)
const day = (date: string, pnl = -2.03) => ({ logDate: date, realizedPnl: pnl, dayCount: 2, accountIds: [fakeKey] })
const expense = (id: string, date = from, amount = 2.50) => ({
  id, entry_date: date, type: 'expense', amount, category: fakeKey, businessKey: 'trading',
  merchantName: fakeKey, notes: fakeKey, brokerAccountSpec: fakeKey,
})
const journal = (data: unknown[], nextCursor: string | null, complete = true) => ({
  ok: true, contentKind: 'user_records', resource: 'journal_calendar', data, nextCursor, complete,
})
const expenses = (data: unknown[], nextCursor: string | null) => ({
  ok: true, contentKind: 'user_records', resource: 'ledger_entries', data, nextCursor,
})
function harness(responses: (Response | (() => Promise<Response>))[]) {
  const requests: URL[] = []
  let count = 0
  const request: typeof fetch = async (url, init) => {
    const target = new URL(String(url))
    requests.push(target)
    assert.equal(target.origin, 'https://ponotrading.com')
    assert.equal(target.search.includes(fakeKey), false)
    assert.equal(init?.method, 'GET')
    assert.equal(init?.redirect, 'manual')
    assert.equal(init?.credentials, 'omit')
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer ' + fakeKey)
    const response = responses[count++]
    assert.ok(response, 'unexpected request')
    return typeof response === 'function' ? await response() : response
  }
  return { ...createFundedFlowReader({ request, now }), requests }
}
const paths = (client: ReturnType<typeof harness>) => client.requests.map((url) => url.pathname.replace('/api/fundedflow/agent/v1', ''))
const code = (result: { ok: false; error: { code: string } } | { ok: true }) => result.ok ? 'ok' : result.error.code

test('starts disconnected; malformed key and date window do not call transport', async () => {
  const client = harness([])
  assert.deepEqual(client.status(), { connected: false, expiresAt: null, storage: 'memory' })
  assert.equal(code(await client.connect('not-a-key')), 'bad_key')
  assert.equal(code(await client.read('journal', { from: '2026-02-30', to })), 'invalid_window')
  assert.equal(code(await client.read('journal', { from: '2026-01-01', to })), 'invalid_window')
  assert.equal(code(await client.read('journal', window)), 'not_connected')
  assert.equal(client.requests.length, 0)
})

test('rejects broader scopes, write opt-ins, or non-owner keys', async () => {
  for (const [payload, expect] of [
    [{ ...me, keyScopes: ['read', 'ledger'] }, 'read_only_key_required'],
    [{ ...me, scopes: { ...me.scopes, ledger: true } }, 'read_only_key_required'],
    [{ ...me, optIns: { ...me.optIns, ledger_write: true } }, 'read_only_key_required'],
    [{ ...me, optIns: {} }, 'read_only_key_required'],
    [{ ...me, ownerScoped: false }, 'bad_response'],
    [{ ...me, status: 'paused' }, 'unauthorized'],
    [{ ...me, expiresAt: '2026-01-01T00:00:00Z' }, 'unauthorized'],
  ] as const) {
    const client = harness([json(payload)])
    const result = await client.connect(fakeKey)
    assert.equal(code(result), expect)
    assert.equal(JSON.stringify(result).includes(fakeKey), false)
    assert.deepEqual(paths(client), ['/me'])
    assert.equal(client.status().connected, false)
  }
})

test('journal honors chosen window, does not expose account identifiers or sum fills', async () => {
  const client = harness([
    json(me), json(me),
    json(journal([day('2026-12-24'), day('2026-12-21')], 'page-2')),
    json(journal([day('2026-12-01', 19), day('2026-11-30')], 'page-3')),
  ])
  assert.equal(code(await client.connect(fakeKey)), 'ok')
  const r = await client.read('journal', window)
  assert.equal(r.ok, true)
  if (r.ok) {
    assert.equal(r.result.currency, null)
    assert.equal(r.result.pagesRead, 2)
    assert.deepEqual(r.result.rows, [
      { date: '2026-12-21', realizedPnl: '-2.03', dayCount: 2 },
      { date: '2026-12-01', realizedPnl: '19.00', dayCount: 2 },
    ])
    assert.equal(JSON.stringify(r).includes(fakeKey), false)
  }
  assert.deepEqual(paths(client), ['/me', '/me', '/journal/calendar', '/journal/calendar'])
  assert.equal(client.requests[2].searchParams.has('from'), false)
  assert.equal(client.requests[3].searchParams.get('cursor'), 'page-2')
})

test('expense server filters, safe projection, two-page provenance and cash/P&L separation', async () => {
  const client = harness([json(me), json(me), json(expenses([expense('unique-1')], 'page-2')), json(expenses([expense('unique-2', to, 1)], null))])
  assert.equal(code(await client.connect(fakeKey)), 'ok')
  const r = await client.read('expenses', window)
  assert.equal(r.ok, true)
  if (r.ok) {
    assert.deepEqual(r.result.rows, [
      { date: from, amount: '2.50', businessKey: 'trading', category: 'Uncategorized' },
      { date: to, amount: '1.00', businessKey: 'trading', category: 'Uncategorized' },
    ])
    assert.equal(r.result.mode, 'owner_read_only')
    assert.equal(r.result.currency, null)
    assert.equal(JSON.stringify(r).includes(fakeKey), false)
  }
  for (const request of client.requests.slice(2)) {
    assert.equal(request.searchParams.get('type'), 'expense')
    assert.equal(request.searchParams.get('from'), from)
    assert.equal(request.searchParams.get('to'), to)
  }
})

test('fails closed on duplicate identities, repeated/invalid cursors and incomplete backend', async () => {
  for (const [view, responses] of [
    ['expenses', [json(expenses([expense('d')], 'page-2')), json(expenses([expense('d')], null))]],
    ['expenses', [json(expenses([expense('d')], 'page-2')), json(expenses([expense('e')], 'page-2'))]],
    ['expenses', [json(expenses([expense('d')], 'https://other.invalid/'))]],
    ['expenses', [json(expenses([expense('d', '2026-11-30')], null))]],
    ['journal', [json(journal([day(from)], null, false))]],
    ['journal', [json(journal([day(from), day(from)], null))]],
  ] as const) {
    const client = harness([json(me), json(me), ...responses])
    await client.connect(fakeKey)
    const result = await client.read(view, window)
    assert.equal(code(result), 'incomplete')
    assert.equal('result' in result, false)
  }
})

test('rejects redirect and never follows a Location or returns it', async () => {
  const client = harness([new Response(null, { status: 302, headers: { Location: 'https://other.invalid/' + fakeKey } })])
  const result = await client.connect(fakeKey)
  assert.equal(code(result), 'bad_response')
  assert.equal(JSON.stringify(result).includes(fakeKey), false)
  assert.deepEqual(paths(client), ['/me'])
})

test('limits response bodies before parsing', async () => {
  const client = harness([new Response(' '.repeat(1024 * 1024 + 1), {
    headers: { 'Content-Type': 'application/json' },
  })])
  assert.equal(code(await client.connect(fakeKey)), 'bad_response')
})

test('429 cooldown prevents another request without exposing response body', async () => {
  const client = harness([json(me), json({ token: fakeKey }, { status: 429, headers: { 'Retry-After': '120' } })])
  await client.connect(fakeKey)
  const result = await client.read('expenses', window)
  assert.deepEqual(result, { ok: false, error: { code: 'rate_limited', message: 'FundedFlow read limit reached. Wait before trying again.', retryAfterSeconds: 120 } })
  assert.equal(code(await client.read('expenses', window)), 'rate_limited')
  assert.deepEqual(paths(client), ['/me', '/me'])
})

test('reauthorizes before every read and drops formerly valid rejected or elevated keys', async () => {
  for (const [response, expect] of [
    [json({ secret: fakeKey }, { status: 401 }), 'unauthorized'],
    [json({ ...me, keyScopes: ['read', 'refresh'] }), 'read_only_key_required'],
  ] as const) {
    const client = harness([json(me), response])
    await client.connect(fakeKey)
    assert.equal(code(await client.read('journal', window)), expect)
    assert.equal(client.status().connected, false)
    assert.deepEqual(paths(client), ['/me', '/me'])
  }
})

test('disconnect invalidates an in-flight request and clears transient credentials', async () => {
  let release: ((response: Response) => void) | undefined
  const client = harness([json(me), () => new Promise((resolve) => { release = resolve })])
  await client.connect(fakeKey)
  const reading = client.read('journal', window)
  assert.equal(code(await client.read('expenses', window)), 'busy')
  assert.equal(client.disconnect().connected, false)
  release?.(json(me))
  assert.equal(code(await reading), 'cancelled')
  assert.equal(code(await client.read('journal', window)), 'not_connected')
  assert.deepEqual(paths(client), ['/me', '/me'])
})

test('caps paging and never publishes a partial snapshot', async () => {
  const pages = Array.from({ length: 8 }, (_, index) => json(expenses([expense('row-' + index)], 'page-' + (index + 1))))
  const client = harness([json(me), json(me), ...pages])
  await client.connect(fakeKey)
  const result = await client.read('expenses', window)
  assert.equal(code(result), 'incomplete')
  assert.equal('result' in result, false)
  assert.equal(paths(client).length, 10)
})
