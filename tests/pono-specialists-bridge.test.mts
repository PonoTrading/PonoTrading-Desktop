import assert from 'node:assert/strict'
import test from 'node:test'

import { installPonoSpecialist, isSpecialistId, specialistIds } from '../overlay/apps/desktop/electron/pono-specialists-bridge.ts'

test('only the five fixed specialist choices are accepted', async () => {
  assert.equal(specialistIds.length, 5)
  for (const id of specialistIds) assert.ok(isSpecialistId(id))
  for (const value of ['--apply', '../pono-quant', 'pono-quant extra', 'PONO-QUANT', null, { id: 'pono-quant' }]) {
    assert.ok(!isSpecialistId(value))
  }
  const badRuntime = { python: 'python', root: 'home', script: 'script', home: 'home' }
  assert.deepEqual(await installPonoSpecialist(badRuntime, 'pono-quant', new AbortController().signal),
    { ok: false, state: 'unavailable' })
})
