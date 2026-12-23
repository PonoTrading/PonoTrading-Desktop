import { lstat, mkdtemp, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron'

import {
  type Analysis, type FileGrant, type Runtime, fail, mainDocumentAllowed, readSelection, runLocalJson, sameFile
} from './pono-bars-bridge.ts'

type Role = 'bars' | 'schedule' | 'openings'
type Row = Record<string, unknown>
type Grant = FileGrant & { role: Role }
type Scope = { owner: WebContents; bars?: Grant; schedule?: Grant; openings?: Grant; release: () => void; sample?: boolean }
type Options = {
  expectedUrl: () => string
  isWindowTrusted: (event: IpcMainInvokeEvent) => boolean
  pick: (event: IpcMainInvokeEvent, role: Role) => Promise<string | null>
  skillDir: () => string
  runtime: () => Promise<Runtime | null>
}
const barsCap = 512n * 1024n * 1024n
const scheduleCap = 4n * 1024n * 1024n
const pageCap = 50
const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[-+]\d{2}:\d{2})$/
const day = /^\d{4}-\d{2}-\d{2}$/
const controls = /[\p{C}\p{Zl}\p{Zp}]/u
const metrics = ['first', 'last', 'open', 'high', 'low', 'close', 'range_points'] as const
const levelKeys = ['previous_high', 'previous_low', 'previous_midpoint', 'previous_close'] as const
const counts = ['expected_count', 'observed_count', 'missing_count', 'excluded_count', 'duplicates'] as const
const summaryKeys = ['sessions', 'complete', 'incomplete', 'compared', 'gap_up', 'gap_down', 'gap_flat',
  'gap_level_spanned', 'previous_midpoint_spanned'] as const

function obj(value: unknown): Row | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Row : null
}

function label(value: unknown, n: number): value is string {
  return typeof value === 'string' && value.trim() === value && !!value && value.length <= n && !controls.test(value)
}

function integer(value: unknown, lo = 0, hi = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= lo && value <= hi
}

function timestamp(value: unknown): value is string {
  return typeof value === 'string' && iso.test(value) && Number.isFinite(Date.parse(value))
}

function number(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

export function sessionOptions(raw: unknown) {
  const values = obj(raw)
  if (!values) return null
  const { barsToken, scheduleToken, symbol, seconds, offset = 0, timezone = null } = values
  if (typeof barsToken !== 'string' || barsToken.length !== 36 ||
      typeof scheduleToken !== 'string' || scheduleToken.length !== 36 || barsToken === scheduleToken ||
      !label(symbol, 96) || !integer(seconds, 1, 86_400) || !integer(offset, 0, 9999) ||
      (timezone !== null && timezone !== 'America/New_York' && timezone !== 'UTC')) return null
  const argv = ['--symbol=' + symbol, '--seconds=' + seconds, '--limit=' + pageCap, '--offset=' + offset]
  if (timezone) argv.push('--schedule-zone=' + timezone)
  return { barsToken, scheduleToken, symbol: symbol.toUpperCase(), seconds, offset, timezone, argv }
}

function project(value: Row, params: NonNullable<ReturnType<typeof sessionOptions>>, expectedSource: string): Analysis {
  const invalid = () => fail('invalid-output', 'The local study did not return a valid bounded result.')
  const { symbol, source, seconds, plan_zone, sessions, next_offset, offset, schema_version } = value
  const summary = obj(value.summary)
  if (symbol !== params.symbol || source !== expectedSource || seconds !== params.seconds || plan_zone !== params.timezone ||
      schema_version !== 1 || offset !== params.offset || !Array.isArray(sessions) || sessions.length > pageCap ||
      !summary || !summaryKeys.every(k => integer(summary[k], 0, 10_000))) return invalid()
  const n = summary.sessions as number
  if (n < 1 || params.offset >= n || sessions.length !== Math.min(pageCap, n - params.offset) ||
      next_offset !== (params.offset + pageCap < n ? params.offset + pageCap : null) ||
      (summary.complete as number) + (summary.incomplete as number) !== n) return invalid()
  const rows: Row[] = []
  let last = ''
  for (const value of sessions) {
    const row = obj(value)
    if (!row || typeof row.session !== 'string' || !day.test(row.session) || row.session <= last ||
        !timestamp(row.start) || !timestamp(row.end_exclusive) || Date.parse(row.start) >= Date.parse(row.end_exclusive) ||
        !counts.every(k => integer(row[k])) || !integer(row.expected_count, 1, 200_000) ||
        (row.observed_count as number) + (row.missing_count as number) !== row.expected_count ||
        row.coverage !== (row.missing_count ? 'incomplete' : 'complete')) return invalid()
    last = row.session
    const observed = obj(row.observed)
    const comparison = obj(row.comparison)
    const vol = obj(row.realized_volatility)
    if (!observed || !comparison || !vol ||
        !metrics.every(k => observed[k] === null || (k === 'first' || k === 'last' ? timestamp(observed[k]) : number(observed[k]))) ||
        (row.observed_count === 0 ? metrics.some(k => observed[k] !== null) : metrics.some(k => observed[k] === null)) ||
        !['verified_grid', 'incomplete_current', 'incomplete_prior', 'no_prior_supplied'].includes(comparison.status as string) ||
        (comparison.prior_session !== null && (typeof comparison.prior_session !== 'string' || !day.test(comparison.prior_session))) ||
        !['computed', 'incomplete_coverage', 'nonpositive_close', 'no_contiguous_pairs'].includes(vol.status as string) ||
        !integer(vol.contiguous_positive_returns, 0, row.observed_count as number) ||
        (vol.status === 'computed' ? !number(vol.realized_unannualized) || vol.realized_unannualized < 0 : vol.realized_unannualized !== null)) return invalid()
    if (row.coverage === 'incomplete' && (comparison.status !== 'incomplete_current' || vol.status !== 'incomplete_coverage')) return invalid()
    const verified = comparison.status === 'verified_grid'
    const levels = obj(comparison.levels)
    const spans = obj(comparison.first_bar_spanning_levels)
    if ((levels && !levelKeys.every(k => number(levels[k]))) ||
        (comparison.levels !== null && !levels)) return invalid()
    if (verified) {
      if (row.coverage !== 'complete' || !levels || !spans || !comparison.prior_session ||
          !levelKeys.every(k => spans[k] === null || timestamp(spans[k])) ||
          !number(comparison.gap_points) || !number(comparison.true_range_points) ||
          comparison.gap_direction !== (comparison.gap_points > 0 ? 'up' : comparison.gap_points < 0 ? 'down' : 'flat') ||
          comparison.first_gap_close_level_span !== (comparison.gap_points ? spans.previous_close : null)) return invalid()
    } else if (spans || ['first_bar_spanning_levels', 'gap_points', 'gap_direction',
          'first_gap_close_level_span', 'true_range_points'].some(k => comparison[k] !== null)) return invalid()
    const projectKeys = (record: Row, keys: readonly string[]) => Object.fromEntries(keys.map(k => [k, record[k]]))
    rows.push({
      session: row.session, start: row.start, end_exclusive: row.end_exclusive, coverage: row.coverage,
      ...projectKeys(row, counts), observed: projectKeys(observed, metrics),
      comparison: {
        ...projectKeys(comparison, ['status', 'prior_session', 'gap_points', 'gap_direction', 'first_gap_close_level_span', 'true_range_points']),
        levels: levels ? projectKeys(levels, levelKeys) : null,
        first_bar_spanning_levels: spans ? projectKeys(spans, levelKeys) : null
      },
      realized_volatility: projectKeys(vol, ['status', 'contiguous_positive_returns', 'realized_unannualized'])
    })
  }
  return { ok: true, result: {
    schema_version: 1, symbol, source, seconds, plan_zone, sessions: rows, offset, next_offset,
    summary: Object.fromEntries(summaryKeys.map(k => [k, summary[k]]))
  } }
}

const structurePage = 10
const referenceNames = ['prior_supplied_session', 'current_week_opening', 'prior_week_opening'] as const
const eventNames = ['range_spans', 'strict_straddles', 'upper_excursion_close_below', 'lower_excursion_close_above'] as const
const structureStatuses = ['eligible', 'incomplete_reference', 'incomplete_current', 'no_reference_supplied',
  'opening_not_yet_completed', 'no_declared_opening', 'no_declared_prior_week_opening']
const structureLevels = ['open', 'high', 'low', 'midpoint', 'close']

export function structureOptions(raw: unknown) {
  const v = obj(raw)
  if (!v || Object.keys(v).some(k => !['barsToken', 'scheduleToken', 'openingsToken', 'symbol', 'seconds',
    'offset', 'timezone', 'projections'].includes(k))) return null
  const p = sessionOptions(v)
  if (!p || !p.timezone || p.seconds >= 86400 || typeof v.openingsToken !== 'string' ||
      v.openingsToken.length !== 36 || [p.barsToken, p.scheduleToken].includes(v.openingsToken) ||
      !Array.isArray(v.projections) || v.projections.length > 8 ||
      !v.projections.every(x => number(x) && x >= 0.01 && x <= 10 && Math.round(x * 100) / 100 === x) ||
      new Set(v.projections).size !== v.projections.length) return null
  const projections = [...v.projections] as number[]
  projections.sort((a,b) => a - b)
  const argv = p.argv.map(x => x.startsWith('--limit=') ? '--limit=' + structurePage : x)
  for (const b of projections) argv.push('--projection=' + b)
  return { ...p, argv, openingsToken: v.openingsToken, projections }
}

function exactKeys(row: Row, keys: readonly string[]) {
  return Object.keys(row).length === keys.length && keys.every(k => Object.hasOwn(row, k))
}

function projectedStructure(raw: Row, params: NonNullable<ReturnType<typeof structureOptions>>, source: string): Analysis {
  const invalid = () => fail('invalid-output', 'The market structure study returned an invalid result.')
  const { schema_version, symbol, seconds, schedule_zone, offset, next_offset, projection_multiples, sessions } = raw
  const summary = obj(raw.summary)
  if (schema_version !== 1 || symbol !== params.symbol || raw.source !== source ||
      seconds !== params.seconds || schedule_zone !== params.timezone || offset !== params.offset ||
      !integer(raw.native_source_count, 1) ||
      !Array.isArray(projection_multiples) || JSON.stringify(projection_multiples) !== JSON.stringify(params.projections) ||
      !summary || !integer(summary.sessions, 1, 10000) || !integer(summary.complete, 0, summary.sessions) ||
      !integer(summary.incomplete) || summary.complete + summary.incomplete !== summary.sessions ||
      !Array.isArray(sessions) || offset >= summary.sessions ||
      sessions.length !== Math.min(structurePage, summary.sessions - offset) ||
      next_offset !== (offset + structurePage < summary.sessions ? offset + structurePage : null)) return invalid()
  const levelsFor = (name: string) => name === 'prior_supplied_session' ? structureLevels :
    [...structureLevels, ...params.projections.flatMap(b => {
      const mult = Number.isInteger(b) ? b.toFixed(1) : String(b)
      return ['upper_' + mult + 'x', 'lower_' + mult + 'x']
    })]
  const summaryRefs = obj(summary.references)
  if (!summaryRefs || !exactKeys(summaryRefs, referenceNames)) return invalid()
  const cleanSummary: Row = {}
  for (const name of referenceNames) {
    const ref = obj(summaryRefs[name])
    if (!ref || !integer(ref.eligible_sessions, 0, summary.complete)) return invalid()
    const statuses = obj(ref.statuses), ls = obj(ref.levels)
    if (!statuses || !ls || Object.entries(statuses).some(([k,v]) => !structureStatuses.includes(k) || !integer(v)) ||
        Object.values(statuses).reduce<number>((a,b) => a + Number(b), 0) !== summary.sessions ||
        (statuses.eligible ?? 0) !== ref.eligible_sessions ||
        !exactKeys(ls, ref.eligible_sessions ? levelsFor(name) : [])) return invalid()
    const cleanLevels: Row = {}
    for (const key of Object.keys(ls)) {
      const es = obj(ls[key])
      if (!es || !exactKeys(es, eventNames)) return invalid()
      const cleanEvents: Row = {}
      for (const event of eventNames) {
        const hit = obj(es[event])
        if (!hit || !integer(hit.sessions, 0, ref.eligible_sessions) || !integer(hit.bars, hit.sessions) ||
            (hit.sessions === 0) !== (hit.bars === 0)) return invalid()
        cleanEvents[event] = { sessions: hit.sessions, bars: hit.bars }
      }
      cleanLevels[key] = cleanEvents
    }
    cleanSummary[name] = { eligible_sessions: ref.eligible_sessions, statuses, levels: cleanLevels }
  }
  const rows: Row[] = []
  let last = ''
  for (const value of sessions) {
    const r = obj(value)
    if (!r || typeof r.session !== 'string' || !day.test(r.session) || r.session <= last ||
        typeof r.week_label_monday !== 'string' || !day.test(r.week_label_monday) ||
        !timestamp(r.start) || !timestamp(r.end_exclusive) || Date.parse(r.start) >= Date.parse(r.end_exclusive) ||
        !counts.every(k => integer(r[k])) || !integer(r.expected_count, 1, 200000) ||
        Number(r.observed_count) + Number(r.missing_count) !== r.expected_count ||
        r.coverage !== (r.missing_count ? 'incomplete' : 'complete')) return invalid()
    last = r.session
    const observed = obj(r.observed), refs = obj(r.references)
    if (!observed || !refs || !metrics.every(k => observed[k] === null ||
        (k === 'first' || k === 'last' ? timestamp(observed[k]) : number(observed[k]))) ||
        (r.observed_count === 0 ? metrics.some(k => observed[k] !== null) : metrics.some(k => observed[k] === null)) ||
        !exactKeys(refs, referenceNames)) return invalid()
    const cleanRefs: Row = {}
    for (const name of referenceNames) {
      const ref = obj(refs[name])
      if (!ref || typeof ref.status !== 'string' || !structureStatuses.includes(ref.status) ||
          !(ref.reference_session === null || (typeof ref.reference_session === 'string' && day.test(ref.reference_session))) ||
          (ref.status === 'eligible' && r.coverage !== 'complete')) return invalid()
      const ls = obj(ref.levels), es = obj(ref.events), keys = levelsFor(name)
      if ((ref.levels !== null && (!ls || !exactKeys(ls, keys) || keys.some(k => !number(ls[k])))) ||
          (ref.status === 'eligible' ? (!ls || !es || !exactKeys(es, keys)) : ref.events !== null)) return invalid()
      const cleanEvents: Row = {}
      if (es) for (const k of keys) {
        const ev = obj(es[k])
        if (!ev || !exactKeys(ev, eventNames)) return invalid()
        const clean: Row = {}
        for (const e of eventNames) {
          const hit = obj(ev[e])
          if (!hit || !integer(hit.bars, 0, Number(r.observed_count)) ||
              (hit.bars ? (!timestamp(hit.first_bar_start) || Date.parse(hit.first_bar_start) < Date.parse(r.start) ||
                Date.parse(hit.first_bar_start) >= Date.parse(r.end_exclusive)) : hit.first_bar_start !== null)) return invalid()
          clean[e] = { bars: hit.bars, first_bar_start: hit.first_bar_start }
        }
        cleanEvents[k] = clean
      }
      cleanRefs[name] = { status: ref.status, reference_session: ref.reference_session, levels: ls,
        events: es ? cleanEvents : null }
    }
    rows.push({ session: r.session, week_label_monday: r.week_label_monday, start: r.start, end_exclusive: r.end_exclusive,
      coverage: r.coverage, ...Object.fromEntries(counts.map(k => [k, r[k]])),
      observed: Object.fromEntries(metrics.map(k => [k, observed[k]])), references: cleanRefs })
  }
  return { ok: true, result: { schema_version: 1, symbol, source, seconds, schedule_zone, offset, next_offset,
      projection_multiples, sessions: rows, summary: { sessions: summary.sessions, complete: summary.complete,
        incomplete: summary.incomplete, references: cleanSummary } } }
}

async function unchanged(grant: Grant): Promise<boolean> {
  try {
    const info = await lstat(grant.file, { bigint: true })
    return info.isFile() && sameFile(info, grant.identity) && await realpath(grant.file) === grant.file
  } catch {
    return false
  }
}

export function registerPonoSessionStudyIpc(ipc: Pick<IpcMain, 'handle'>, options: Options): () => void {
  const scopes = new Map<WebContents, Scope>()
  let generation = 0
  let active: { owner: WebContents; controller?: AbortController } | undefined
  const permitted = (event: IpcMainInvokeEvent) => options.isWindowTrusted(event) && mainDocumentAllowed(event, options.expectedUrl)
  const denied = () => fail('not-allowed', 'Use the main desktop Research workspace for local session studies.')
  const busy = () => fail('busy', 'Wait for the current file selection or session study.')
  const expired = () => fail('selection-expired', 'Select both files again in this workspace.')
  const changed = () => fail('file-changed', 'A selected file changed. Re-select it before running the study.')

  function release(owner: WebContents) {
    const s = scopes.get(owner)
    if (s) {
      owner.removeListener('destroyed', s.release)
      scopes.delete(owner)
    }
    if (active?.owner === owner) active.controller?.abort()
  }

  function ownerScope(owner: WebContents): Scope {
    let s = scopes.get(owner)
    if (!s) {
      s = { owner, release: () => release(owner) }
      scopes.set(owner, s)
      owner.once('destroyed', s.release)
    }
    return s
  }

  ipc.handle('hermes:pono-session-study:example', async event => {
    if (!permitted(event)) return denied()
    if (active) return busy()
    const g = generation
    active = { owner: event.sender }
    try {
      const dir = path.join(options.skillDir(), 'examples', 'session-study')
      const [bars, schedule] = await Promise.all([
        readSelection(path.join(dir, 'bars.csv'), 64n * 1024n),
        readSelection(path.join(dir, 'windows.csv'), 64n * 1024n)
      ])
      if (!permitted(event) || g !== generation) return denied()
      if (bars?.format !== 'csv' || schedule?.format !== 'csv') {
        return fail('sample-unavailable', 'The bundled session study example could not be opened.')
      }
      const scope = ownerScope(event.sender)
      scope.bars = { ...bars, role: 'bars' }
      scope.schedule = { ...schedule, role: 'schedule' }
      delete scope.openings
      scope.sample = true
      return { ok: true, bars: { token: bars.token, name: 'Sample price bars', format: 'csv' },
        schedule: { token: schedule.token, name: 'Sample session schedule', format: 'csv' } }
    } catch {
      return fail('sample-unavailable', 'The bundled session study example could not be opened.')
    } finally {
      active = undefined
    }
  })

  ipc.handle('hermes:pono-session-study:pick', async (event, role) => {
    if (!permitted(event)) return denied()
    if (role !== 'bars' && role !== 'schedule' && role !== 'openings') return fail('invalid-options', 'Choose bars, a session schedule or weekly opening declarations.')
    if (active) return busy()
    const g = generation
    active = { owner: event.sender }
    try {
      const selected = await options.pick(event, role)
      if (!selected) return fail('cancelled', 'No file selected.')
      if (!permitted(event) || g !== generation) return denied()
      const f = await readSelection(selected, role === 'bars' ? barsCap : scheduleCap)
      if (!permitted(event) || g !== generation) return denied()
      if (!f || !(role !== 'bars' ? f.format === 'csv' : f.format === 'csv' || f.format === 'parquet')) {
        return fail('invalid-file', role === 'bars'
          ? 'Choose a normalized local CSV or Parquet file no larger than 512 MiB.'
          : 'Choose a local schedule CSV no larger than 4 MiB.')
      }
      const scope = ownerScope(event.sender)
      if (scope.sample) {
        delete scope.bars
        delete scope.schedule
        delete scope.openings
        scope.sample = false
      }
      const selectionRole: Role = role
      scope[selectionRole] = { ...f, role: selectionRole }
      const name = path.basename(f.file).replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ').slice(0, 180)
      return { ok: true, selection: { token: f.token, name, format: f.format } }
    } catch {
      return fail('invalid-file', 'The selected local file could not be opened.')
    } finally {
      active = undefined
    }
  })
  ipc.handle('hermes:pono-session-study:cancel', event => {
    if (!permitted(event) || active?.owner !== event.sender || !active.controller) return false
    active.controller.abort()
    return true
  })
  ipc.handle('hermes:pono-session-study:run', async (event, raw): Promise<Analysis> => {
    if (!permitted(event)) return denied()
    if (active) return busy()
    const p = sessionOptions(raw)
    if (!p) return fail('invalid-options', 'Select two files and enter the instrument and native interval.')
    const s = scopes.get(event.sender)
    const a = s?.bars, b = s?.schedule
    if (!a || !b || a.token !== p.barsToken || b.token !== p.scheduleToken ||
        Math.min(a.expires, b.expires) < Date.now()) return expired()
    if (a.file === b.file) return fail('invalid-options', 'Choose separate price data and session schedule files.')
    const source = s?.sample ? 'synthetic sample' : 'local file'
    if (s?.sample && (p.symbol !== 'DEMO' || p.seconds !== 60)) {
      return fail('invalid-options', 'The sample uses DEMO and one-minute bars.')
    }
    const g = generation
    const controller = new AbortController()
    active = { owner: event.sender, controller }
    const stop = () => controller.abort()
    const valid = () => !controller.signal.aborted && g === generation && permitted(event) && scopes.get(event.sender) === s
    event.sender.once('destroyed', stop)
    let scratch: string | undefined
    try {
      const runtime = await options.runtime()
      if (!valid()) return expired()
      if (!runtime || !path.isAbsolute(runtime.python)) return fail('runtime', 'Local Python is not configured for this build.')
      if (!(await unchanged(a)) || !(await unchanged(b))) { release(event.sender); return changed() }
      if (!valid()) return expired()
      scratch = await mkdtemp(path.join(os.tmpdir(), 'pono-session-'))
      if (!valid()) return expired()
      const result = await runLocalJson({
        runtime, script: path.join(options.skillDir(), 'scripts', 'session_study.py'), trustedSiblingImport: true,
        args: [a.file, '--schedule=' + b.file, '--scratch-dir=' + scratch, '--source=' + source, ...p.argv],
        signal: controller.signal, ms: 180_000, limit: 128 * 1024,
        failure: stderr => /pyarrow/i.test(stderr)
          ? fail('parquet-runtime', 'Parquet needs PyArrow in the local Python runtime. CSV works without it.')
          : /zone|offset/i.test(stderr)
            ? fail('schedule-timezone', 'Verify the session offsets and timezone database. Explicit offsets can be used without an IANA check.')
            : fail('study-failed', 'Verify schedule columns and order, native interval, instrument, and normalized OHLC columns.')
      })
      if (g !== generation || !permitted(event)) return expired()
      if (!result.ok) return result
      if (!(await unchanged(a)) || !(await unchanged(b))) { release(event.sender); return changed() }
      if (!valid()) return expired()
      return project(result.result, p, source)
    } catch {
      return fail('study-failed', 'The local study could not access the selected files or temporary storage.')
    } finally {
      event.sender.removeListener('destroyed', stop)
      if (scratch) await rm(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 }).catch(() => undefined)
      active = undefined
    }
  })

  ipc.handle('hermes:pono-session-study:run-structure', async (event, raw): Promise<Analysis> => {
    if (!permitted(event)) return denied()
    if (active) return busy()
    const p = structureOptions(raw)
    if (!p) return fail('invalid-options', 'Select three files and enter the instrument and native interval.')
    const s = scopes.get(event.sender)
    const a = s?.bars, b = s?.schedule, c = s?.openings
    if (!a || !b || !c || s?.sample || a.token !== p.barsToken || b.token !== p.scheduleToken || c.token !== p.openingsToken ||
        Math.min(a.expires, b.expires, c.expires) < Date.now()) return expired()
    if (new Set([a.file,b.file,c.file]).size !== 3) return fail('invalid-options', 'Choose three separate files.')
    const source = 'local file'
    const g = generation
    const controller = new AbortController()
    active = { owner: event.sender, controller }
    const stop = () => controller.abort()
    const valid = () => !controller.signal.aborted && g === generation && permitted(event) && scopes.get(event.sender) === s
    event.sender.once('destroyed', stop)
    let scratch: string | undefined
    try {
      const runtime = await options.runtime()
      if (!valid()) return expired()
      if (!runtime || !path.isAbsolute(runtime.python)) return fail('runtime', 'Local Python is not configured for this build.')
      if (!(await unchanged(a)) || !(await unchanged(b)) || !(await unchanged(c))) { release(event.sender); return changed() }
      if (!valid()) return expired()
      scratch = await mkdtemp(path.join(os.tmpdir(), 'pono-session-'))
      if (!valid()) return expired()
      const result = await runLocalJson({
        runtime, script: path.join(options.skillDir(), 'scripts', 'market_structure.py'), trustedSiblingImport: true,
        args: [a.file, '--schedule=' + b.file, '--week-openings=' + c.file, '--scratch-dir=' + scratch, '--source=' + source, ...p.argv],
        signal: controller.signal, ms: 180_000, limit: 512 * 1024,
        failure: stderr => /pyarrow/i.test(stderr)
          ? fail('parquet-runtime', 'Parquet needs PyArrow in the local Python runtime. CSV works without it.')
          : /zone|offset/i.test(stderr)
            ? fail('schedule-timezone', 'Verify the session offsets and timezone database. Explicit offsets can be used without an IANA check.')
            : fail('study-failed', 'Verify schedule columns and order, native interval, instrument, and normalized OHLC columns.')
      })
      if (g !== generation || !permitted(event)) return expired()
      if (!result.ok) return result
      if (!(await unchanged(a)) || !(await unchanged(b)) || !(await unchanged(c))) { release(event.sender); return changed() }
      if (!valid()) return expired()
      return projectedStructure(result.result, p, source)
    } catch {
      return fail('study-failed', 'The local study could not access the selected files or temporary storage.')
    } finally {
      event.sender.removeListener('destroyed', stop)
      if (scratch) await rm(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 }).catch(() => undefined)
      active = undefined
    }
  })

  return () => {
    generation++
    for (const owner of scopes.keys()) release(owner)
    active?.controller?.abort()
  }
}
