import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { mainDocumentAllowed } from '../overlay/apps/desktop/electron/pono-bars-bridge.ts'
import { createFundedFlowReader } from '../overlay/apps/desktop/electron/pono-fundedflow.ts'
import { registerPonoFundedFlowIpc } from '../overlay/apps/desktop/electron/pono-fundedflow-bridge.ts'

const url = 'file:///PonoTrading/dist/index.html'
const fakeKey = 'ffa_' + 'x'.repeat(43)
const expiresAt = '2027-01-22T22:00:00.000Z'
const view = 'journal', window = { from: '2026-12-01', to: '2026-12-22' }
const me = { ok: true, ownerScoped: true, apiVersion: '1.21.0', status: 'active',
  keyScopes: ['read'], scopes: { read: true, refresh: false }, optIns: { post_imports: false, ledger_write: false }, expiresAt }
const calendar = { ok: true, resource: 'journal_calendar', contentKind: 'user_records', complete: true,
  data: [{ logDate: '2026-12-02', dayCount: 1, realizedPnl: 10 }], nextCursor: null }

class Window extends EventEmitter {
  mainFrame = { url }
  destroyed = false
  isDestroyed() { return this.destroyed }
  event(frame = this.mainFrame) { return { sender: this, senderFrame: frame } }
}

function harness(request: typeof fetch = async u => Response.json(String(u).endsWith('/me') ? me : calendar)) {
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  let made = 0
  let fetched = 0
  const clearForRouteChange = registerPonoFundedFlowIpc({ handle: (key, handler) => { handlers.set(key, handler as (...args: unknown[]) => unknown) } }, {
    isTrusted: (event) => mainDocumentAllowed(event, () => url),
    createReader: () => {
      made++
      return createFundedFlowReader({
        now: () => Date.parse('2026-12-22T22:00:00Z'),
        request: (u, options) => { fetched++; return request(u, options) }
      })
    }
  })
  const call = async (method: string, event: unknown, ...args: unknown[]) => {
    const handler = handlers.get('hermes:pono-fundedflow:' + method)
    assert.ok(handler)
    return await handler(event, ...args) as Record<string, unknown>
  }
  return { call, clearForRouteChange, made: () => made, fetched: () => fetched }
}

test('foreign frame or non-app document cannot connect, read, status or disconnect', async () => {
  const h = harness()
  const window = new Window()
  for (const e of [window.event({ url }), window.event({ url: 'https://other.invalid' })]) {
    for (const m of ['connect', 'read', 'status', 'disconnect']) {
      const r = await h.call(m, e, fakeKey)
      assert.equal(r.ok, false)
      assert.match(JSON.stringify(r), /not_allowed/)
      assert.equal(JSON.stringify(r).includes(fakeKey), false)
    }
  }
  window.mainFrame.url = 'https://other.invalid'
  assert.equal((await h.call('connect', window.event(), fakeKey)).ok, false)
  assert.equal(h.made(), 0)
  assert.equal(h.fetched(), 0)
})

test('two trusted windows get completely separate credentials and no automatic reads', async () => {
  const h = harness(), a = new Window(), b = new Window()
  assert.deepEqual(await h.call('status', a.event()), { ok: true, result: { connected: false, expiresAt: null, storage: 'memory' } })
  assert.equal(h.made(), 0)
  assert.equal(h.fetched(), 0)
  const link = await h.call('connect', a.event(), fakeKey)
  assert.deepEqual(link, { ok: true, result: { connected: true, expiresAt, storage: 'memory' } })
  assert.equal(h.fetched(), 1)
  assert.equal((await h.call('read', b.event(), view, window)).ok, false)
  assert.equal(h.fetched(), 1)
  assert.equal((await h.call('read', a.event(), view, window)).ok, true)
  assert.equal(h.fetched(), 3)
  assert.equal((await h.call('disconnect', a.event())).ok, true)
  assert.equal((await h.call('read', a.event(), view, window)).ok, false)
  assert.equal(h.fetched(), 3)
  assert.equal(a.listenerCount('destroyed'), 0)
})

test('main navigation, renderer crash, and destruction dispose leases', async () => {
  for (const [name, args] of [
    ['did-start-navigation', [{ isMainFrame: true }]],
    ['did-start-navigation', [{}, url, false, true]],
    ['did-navigate', []],
    ['render-process-gone', []],
    ['destroyed', []],
  ] as const) {
    const h = harness(), a = new Window()
    await h.call('connect', a.event(), fakeKey)
    a.emit('did-start-navigation', {}, url, false, false)
    a.emit('did-start-navigation', {isMainFrame: true,isSameDocument: true})
    a.emit('did-start-navigation', {}, url+'#route', true, true)
    assert.match(JSON.stringify(await h.call('status', a.event())), /"connected":true/)
    if (name === 'destroyed') a.destroyed = true
    a.emit(name, ...args)
    assert.equal(a.listenerCount('destroyed'), 0)
    if (!a.destroyed) assert.match(JSON.stringify(await h.call('status', a.event())), /"connected":false/)
    assert.equal((await h.call('read', a.event(), view, window)).ok, false)
    assert.equal(h.fetched(), 1)
  }
})

test('disconnect aborts in flight and suppresses a stale read response', async () => {
  let calls = 0, release: ((r: Response) => void) | undefined
  let upstream: AbortSignal | null | undefined
  const h = harness(async (_u, opts) => {
    if (++calls === 1) return Response.json(me)
    upstream = opts?.signal
    return new Promise<Response>((resolve) => { release = resolve })
  })
  const a = new Window()
  await h.call('connect', a.event(), fakeKey)
  const result = h.call('read', a.event(), view, window)
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.equal(calls, 2)
  await h.call('disconnect', a.event())
  assert.equal(upstream?.aborted, true)
  release?.(Response.json(me))
  assert.match(JSON.stringify(await result), /cancelled/)
})

test('destruction while connecting suppresses stale credential success', async () => {
  let release: ((r: Response) => void) | undefined
  const h = harness(() => new Promise<Response>(resolve => { release = resolve }))
  const a = new Window()
  const result = h.call('connect', a.event(), fakeKey)
  a.destroyed = true
  a.emit('destroyed')
  release?.(Response.json(me))
  assert.match(JSON.stringify(await result), /cancelled/)
  assert.equal(a.listenerCount('did-start-navigation'), 0)
})

test('main route change clears only that window', async () => {
  const h = harness(), a = new Window(), b = new Window()
  await h.call('connect', a.event(), fakeKey)
  await h.call('connect', b.event(), fakeKey)
  h.clearForRouteChange(a as never)
  assert.match(JSON.stringify(await h.call('status', a.event())), /"connected":false/)
  assert.match(JSON.stringify(await h.call('status', b.event())), /"connected":true/)
})
