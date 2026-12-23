import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { cp, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { registerPonoSessionStudyIpc, sessionOptions } from '../overlay/apps/desktop/electron/pono-session-study-bridge.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const skillDir = path.join(root, 'overlay/skills/finance/pono-bars')
const probe = spawnSync(process.env.PONO_TEST_PYTHON || (process.platform === 'win32' ? 'python' : 'python3'),
  ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' })
const python = probe.stdout?.trim() || ''
assert.ok(path.isAbsolute(python), 'Set PONO_TEST_PYTHON to a Python 3.11+ runtime')
const url = 'file:///desktop/dist/index.html'
const channel = 'hermes:pono-session-study:'

async function exercise(fn: (f: any) => Promise<void>, mock?: string) {
  const scratch = await mkdtemp(path.join(os.tmpdir(), 'session-bridge-test-'))
  const file = path.join(scratch, 'bars.csv')
  const plan = path.join(scratch, 'windows.csv')
  const receiver = { url: url + '#/trading' }
  const sender = Object.assign(new EventEmitter(), { mainFrame: receiver })
  const owner = { sender, senderFrame: receiver }
  const outside = { sender, senderFrame: { url: 'https://untrusted.invalid' } }
  let auth = true, picks = 0, barSelection = file, planSelection = plan
  let changeDuringPick = () => undefined
  try {
    await cp(path.join(root, 'examples/session-study/bars.csv'), file)
    await cp(path.join(root, 'examples/session-study/windows.csv'), plan)
    let scripts = skillDir
    if (mock) {
      scripts = scratch
      const { mkdir } = await import('node:fs/promises')
      await mkdir(path.join(scratch, 'scripts'))
      await writeFile(path.join(scratch, 'scripts/session_study.py'), mock)
    }
    const handlers = new Map<string, Function>()
    const invalidate = registerPonoSessionStudyIpc({ handle: (id, fn) => handlers.set(id, fn) } as any, {
      expectedUrl: () => auth ? url : '',
      isWindowTrusted: event => event.sender === sender as any,
      skillDir: () => scripts,
      runtime: async () => ({ python }),
      pick: async (_event, role) => {
        picks++
        changeDuringPick()
        return role === 'bars' ? barSelection : planSelection
      }
    })
    const call = (name: string, data?: unknown, event = owner) => handlers.get(channel + name)!(event, data)
    const grants = async () => {
      const b = await call('pick','bars'), p = await call('pick','schedule')
      assert.equal(b.ok, true); assert.equal(p.ok, true)
      assert.ok(!JSON.stringify([b, p]).includes(scratch))
      return { barsToken: b.selection.token, scheduleToken: p.selection.token, symbol: 'DEMO', seconds: 60 }
    }
    await fn({ file, plan, scratch, call, grants, sender, outside, invalidate, picks: () => picks,
      auth: (v: boolean) => { auth = v },
      selection: (role: string, next: string) => { if (role === 'bars') barSelection = next; else planSelection = next },
      afterPick: (fn: () => void) => { changeDuringPick = fn }
    })
    invalidate()
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

test('fixed argv cannot pass paths, output flags or interval switches', () => {
  const token = '0'.repeat(36), second = '1'.repeat(36)
  const r = sessionOptions({ barsToken: token, scheduleToken: second, symbol: '--output=/tmp/not-a-flag',
    seconds: 60, path: '/tmp/arbitrary', output: '/tmp/arbitrary' })
  assert.deepEqual(r?.argv, ['--symbol=--output=/tmp/not-a-flag','--seconds=60','--limit=50','--offset=0'])
  assert.equal(sessionOptions({ barsToken: token, scheduleToken: token, symbol: 'DEMO', seconds: 60 }), null)
})

test('gated native pick role, token swapping and actual deterministic study', async () => exercise(async f => {
  assert.equal((await f.call('pick', 'calendar')).error.code, 'invalid-options')
  assert.equal((await f.call('pick', 'bars', f.outside)).error.code, 'not-allowed')
  assert.equal(f.picks(), 0)
  const args = await f.grants()
  const swap = await f.call('run', { ...args, barsToken: args.scheduleToken, scheduleToken: args.barsToken })
  assert.equal(swap.error.code, 'selection-expired')
  const result = await f.call('run', args)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.ok(!JSON.stringify(result).includes(f.scratch))
  assert.equal(result.result.summary.complete, 3)
  const b = result.result.sessions[1]
  assert.equal(b.comparison.gap_points, 6)
  assert.equal(b.comparison.levels.previous_midpoint, 101.5)
  assert.equal(result.result.sessions[2].comparison.status, 'incomplete_current')
}))

test('file role rejects Parquet as schedule, and changed source invalidates both grants', async () => exercise(async f => {
  const wrong = path.join(f.scratch, 'fake.parquet')
  await writeFile(wrong, 'not a schedule')
  f.selection('schedule', wrong)
  assert.equal((await f.call('pick', 'schedule')).error.code, 'invalid-file')
  f.selection('schedule', f.plan)
  const args = await f.grants()
  await writeFile(f.file, (await readFile(f.file, 'utf8')) + '\n')
  assert.equal((await f.call('run', args)).error.code, 'file-changed')
  assert.equal((await f.call('run', args)).error.code, 'selection-expired')
}))

test('official sign-out/invalidation prevents new or stale native grants', async () => exercise(async f => {
  f.auth(false)
  assert.equal((await f.call('pick', 'bars')).error.code, 'not-allowed')
  assert.equal(f.picks(), 0)
  f.auth(true)
  const args = await f.grants()
  f.auth(false)
  f.invalidate()
  assert.equal((await f.call('run', args)).error.code, 'not-allowed')
  f.auth(true)
  assert.equal((await f.call('run', args)).error.code, 'selection-expired')
  f.afterPick(() => f.invalidate())
  assert.equal((await f.call('pick', 'bars')).error.code, 'not-allowed')
}))

test('cancel terminates pending work without exposing source or scratch paths', async () => exercise(async f => {
  const args = await f.grants()
  const pending = f.call('run', args)
  const marker = path.join(f.scratch, 'child-ran')
  let privateScratch = ''
  for (let i = 0; !privateScratch && i < 100; i++) {
    privateScratch = await readFile(marker, 'utf8').catch(() => '')
    if (!privateScratch) await new Promise(resolve => setTimeout(resolve, 20))
  }
  assert.ok(privateScratch, 'test child entered Python')
  assert.equal(await f.call('cancel', undefined, f.outside), false)
  assert.equal(await f.call('cancel'), true)
  const out = await pending
  assert.equal(out.ok, false)
  assert.ok(['selection-expired', 'cancelled'].includes(out.error.code))
  assert.ok(!JSON.stringify(out).includes(f.scratch))
  await assert.rejects(stat(privateScratch), { code: 'ENOENT' })
}, "import sys,time\nfrom pathlib import Path\nPath(sys.argv[1]).with_name('child-ran').write_text(next(s.split('=',1)[1] for s in sys.argv if s.startswith('--scratch-dir=')))\ntime.sleep(15)\n"))


test('built-in sample uses a fixed packaged pair, not a picker or previous user grant', async () => exercise(async f => {
  const user = await f.grants()
  assert.equal(f.picks(), 2)
  const result = await f.call('example')
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(f.picks(), 2)
  const r = await f.call('run', { barsToken: result.bars.token, scheduleToken: result.schedule.token,
    symbol: 'DEMO', seconds: 60 })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.result.source, 'synthetic sample')
  assert.equal(r.result.summary.compared, 1)
  const stale = await f.call('run', user)
  assert.equal(stale.error.code, 'selection-expired')
  const handoff = await f.call('pick', 'bars')
  assert.equal(handoff.ok, true)
  const mixed = await f.call('run', { barsToken: handoff.selection.token, scheduleToken: result.schedule.token, symbol: 'DEMO', seconds: 60 })
  assert.equal(mixed.error.code, 'selection-expired')
  assert.equal(f.picks(), 3)
}))

test('market structure requires three role-bound grants and projects actual local study', async () => exercise(async f => {
  const args = await f.grants()
  const opening = path.join(f.scratch, 'weekly.csv')
  await writeFile(opening, 'session\n2026-03-09\n')
  f.selection('openings', opening)
  const picked = await f.call('pick', 'openings')
  assert.equal(picked.ok, true)
  const request = { ...args, openingsToken: picked.selection.token, timezone: 'America/New_York', projections: [.5] }
  assert.equal((await f.call('run-structure', { ...request, path: 'arbitrary' })).error.code, 'invalid-options')
  assert.equal((await f.call('run-structure', { ...request, openingsToken: args.scheduleToken })).error.code, 'invalid-options')
  assert.equal((await f.call('run-structure', request, f.outside)).error.code, 'not-allowed')
  const result = await f.call('run-structure', request)
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.ok(!JSON.stringify(result).includes(f.scratch))
  assert.equal(result.result.summary.references.current_week_opening.eligible_sessions, 1)
  const r = result.result.sessions[3].references.current_week_opening
  assert.equal(r.levels.midpoint, 108)
  assert.equal(r.levels['upper_0.5x'], 122)
  assert.equal(result.result.sessions[2].references.current_week_opening.events, null)
  await writeFile(opening, 'session\n')
  assert.equal((await f.call('run-structure', request)).error.code, 'file-changed')
  assert.equal((await f.call('run-structure', request)).error.code, 'selection-expired')
}))
