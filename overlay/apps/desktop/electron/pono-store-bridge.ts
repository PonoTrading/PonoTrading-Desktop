import { propCommand } from './pono-prop-wire.ts'
import { createHash } from 'node:crypto'
import { link, lstat, mkdtemp, realpath, rmdir, unlink } from 'node:fs/promises'
import path from 'node:path'

import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron'

import {
  allowedLocalPath,
  fail,
  type Analysis,
  type Failure,
  type FileGrant,
  mainDocumentAllowed,
  readSelection,
  type Runtime,
  runLocalJson,
  sameFile
} from './pono-bars-bridge.ts'

import { analyticsWire, calendarArgs, calendarWire, ledgerDate } from './pono-analytics-wire.ts'

type Kind = 'trade' | 'expense' | 'income'
type Command = 'calendar' | 'analytics' | 'list' | 'create' | 'update' | 'delete' | 'preview-import' | 'import-csv' | 'export-csv'
type Identity = { key: string; signedIn: boolean; generation: number }
type Profile = { profile: string; profileGeneration: number }
type Mode = 'local' | 'member'
type Scope = Identity & Profile & { mode: Mode; selectionGeneration: number }
type Selection = { mode: Mode; generation: number; member?: Identity & Profile }
type ScopeStatus = { available: boolean; signedIn: boolean; mode: Mode; memberAvailable: boolean; generation: number }
type Args = Record<string, unknown>
type Preview = { grant: FileGrant; scope: Scope; kind: Kind; nt8?: Args }
type Options = {
  expectedUrl: () => string
  isWindowTrusted: (event: IpcMainInvokeEvent) => boolean
  getIdentity: () => Identity | null
  getProfile: () => Profile
  notifySelectionChange: (owner: WebContents) => void
  script: () => string
  propScript?: () => string
  dataRoot: () => string
  runtime: () => Promise<Runtime | null>
  importPick: (event: IpcMainInvokeEvent) => Promise<string | null>
  exportPick: (event: IpcMainInvokeEvent, kind: Kind) => Promise<string | null>
}

const fileLimit = 64n * 1024n * 1024n
const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const scopeKey = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
const fieldNames = {
  trade: ['timestamp', 'symbol', 'side', 'quantity', 'gross_pnl', 'fees', 'currency', 'notes', 'account', 'entry_timestamp', 'entry_price', 'exit_price'],
  expense: ['date', 'description', 'category', 'amount', 'currency', 'notes'],
  income: ['date', 'description', 'category', 'amount', 'currency', 'notes']
} as const

function object(value: unknown): Args | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Args : null
}

function domainKind(value: unknown): Kind | null {
  if (value === 'journal') return 'trade'
  if (value === 'expenses') return 'expense'
  if (value === 'income') return 'income'
  return null
}

function onlyFields(record: Args, keys: readonly string[]): Args {
  return Object.fromEntries(keys.filter(key => Object.hasOwn(record, key)).map(key => [key, record[key]]))
}

function recordInput(value: unknown, kind: Kind): Args | null {
  const record = object(value)
  if (!record || Object.keys(record).some(key => !fieldNames[kind].includes(key as never))) return null
  // Domain rules and canonical decimal handling are owned by ledger_store.py.
  // At this boundary accept only bounded string fields; optional blank fields
  // may be omitted, but no arbitrary nested object reaches the child.
  const cleaned: Args = {}
  for (const key of fieldNames[kind]) {
    const cell = record[key]
    if (cell === undefined || cell === null) continue
    if (typeof cell !== 'string' || cell.length > (key === 'notes' ? 2000 : 512) || cell.includes('\0')) return null
    cleaned[key] = cell
  }
  return cleaned
}

function cleanRecord(value: unknown, kind: Kind): Args | null {
  const record = object(value)
  if (!record || typeof record.id !== 'string' || !id.test(record.id) || !integer(record.revision, 1)) return null
  const result = onlyFields(record, [...fieldNames[kind], 'id', 'revision', 'created_at', 'updated_at', 'net_pnl'])
  for (const [key, cell] of Object.entries(result)) {
    if (key !== 'revision' && cell != null && (typeof cell !== 'string' || cell.length > 2000)) return null
  }
  const source = object(record.source)
  if (source) {
    const metadata = onlyFields(source, ['origin', 'label', 'external_id'])
    for (const cell of Object.values(metadata)) if (cell != null && (typeof cell !== 'string' || cell.length > 512)) return null
    // A stored CSV label is display metadata only; do not serialize paths.
    if (typeof metadata.label === 'string') metadata.label = metadata.label.split(/[\\/]/).at(-1)
    result.source = metadata
  }
  return result
}

function integer(value: unknown, min: number, max = 0x7fffffff): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
}

function nt8Options(value: unknown): Args | null {
  const settings = object(value)
  if (!settings || Object.keys(settings).length !== 6) return null
  const { namespace, zone, time_format, currency, profit_basis, fees } = settings
  if (typeof namespace !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/.test(namespace) ||
      typeof zone !== 'string' || zone.length > 80 || !/^[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+)*$/.test(zone) ||
      typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency) ||
      !['iso', 'us-12h', 'us-24h'].includes(time_format as string) ||
      !['gross', 'net'].includes(profit_basis as string) ||
      !['commission-only', 'itemized'].includes(fees as string)) return null
  return { namespace, zone, time_format, currency, profit_basis, fees }
}

function sanitizeResult(command: Command, kind: Kind, result: Args): Analysis {
  const invalid = () => fail('invalid-output', 'The local store returned an unreadable result.')
  if (command === 'analytics') {
    const report = analyticsWire(kind, result)
    return report ? { ok: true, result: report } : invalid()
  }
  if (command === 'list') {
    if (!Array.isArray(result.records) || result.records.length > 500 || !integer(result.total, 0) ||
        !integer(result.limit, 1, 500) || !integer(result.offset, 0)) return invalid()
    const records = result.records.map(value => cleanRecord(value, kind))
    if (records.includes(null)) return invalid()
    const rawTotals = object(result.totals_by_currency)
    const totals: Record<string, Args> = {}
    for (const [currency, group] of Object.entries(rawTotals ?? {})) {
      const entry = object(group)
      if (!/^[A-Z]{3}$/.test(currency) || !entry || !integer(entry.count, 0)) return invalid()
      const numbers = kind === 'trade' ? ['gross_pnl', 'fees', 'net_pnl'] : ['amount']
      const wire: Args = { count: entry.count }
      for (const key of numbers) {
        if (typeof entry[key] !== 'string' || !/^-?\d{1,32}(?:\.\d{1,16})?$/.test(entry[key])) return invalid()
        wire[key] = entry[key]
      }
      totals[currency] = wire
    }
    return { ok: true, result: {
      schema_version: 1, kind, records, total: result.total, limit: result.limit, offset: result.offset,
      totals_by_currency: totals
    } }
  }
  if (command === 'create' || command === 'update') {
    const record = cleanRecord(result.record, kind)
    return record ? { ok: true, result: { record } } : invalid()
  }
  if (command === 'delete') {
    return result.deleted === true && typeof result.id === 'string' && id.test(result.id)
      ? { ok: true, result: { id: result.id, deleted: true } } : invalid()
  }
  if (command === 'export-csv') {
    return integer(result.exported, 0) ? { ok: true, result: { exported: result.exported } } : invalid()
  }
  if (!integer(result.imported, 0) || !integer(result.duplicates, 0) || !integer(result.total, 0)) return invalid()
  const provider: Args = {}
  if (result.provider === 'nt8-trades') {
    if (!integer(result.unmapped, 0, 250_000) || !Array.isArray(result.sample) || result.sample.length > 5) return invalid()
    const sample: Args[] = []
    const keys = ['timestamp', 'symbol', 'side', 'quantity', 'gross_pnl', 'fees', 'net_pnl', 'currency']
    for (const value of result.sample) {
      const row = object(value)
      if (!row || !keys.every(key => typeof row[key] === 'string' && (row[key] as string).length <= 120)) return invalid()
      sample.push(onlyFields(row, keys))
    }
    Object.assign(provider, { provider: result.provider, unmapped: result.unmapped, sample })
  }
  return { ok: true, result: {
    ...provider, imported: result.imported, duplicates: result.duplicates, total: result.total,
    ...(command === 'preview-import' ? { preview: true } : {})
  } }
}

function classifyFailure(raw: string): Failure {
  // Messages may have account or folder names. None of them cross IPC.
  if (/no such file|could not read|permission denied/i.test(raw)) return fail('file-unavailable', 'The selected CSV or local store was unavailable.')
  if (/conflict|revision|not found|changed/i.test(raw)) return fail('conflict', 'The data changed or a record conflicts. Refresh and try again.')
  if (/too many analytics groups/i.test(raw)) return fail('analytics-limit', 'This report is too large. For the business ledger, choose a shorter date range and run it again.')
  if (/already exists|would overwrite/i.test(raw)) return fail('export-exists', 'That CSV already exists. Choose a new filename.')
  return fail('invalid-record', 'Check the required fields, exact decimals, and normalized CSV columns.')
}

function matchesScope(a: Scope, b: Scope) {
  return a.key === b.key && a.signedIn === b.signedIn && a.generation === b.generation &&
    a.profile === b.profile && a.profileGeneration === b.profileGeneration &&
    a.mode === b.mode && a.selectionGeneration === b.selectionGeneration
}

async function unchanged(grant: FileGrant) {
  try {
    const info = await lstat(grant.file, { bigint: true })
    return info.isFile() && sameFile(info, grant.identity) && (await realpath(grant.file)) === grant.file
  } catch {
    return false
  }
}

async function newCsvName(selected: string): Promise<string | null> {
  if (!allowedLocalPath(selected) || path.extname(selected).toLowerCase() !== '.csv') return null
  const folder = await realpath(path.dirname(selected))
  if (!allowedLocalPath(folder) || !(await lstat(folder)).isDirectory()) return null
  return path.join(folder, path.basename(selected))
}

function within(directory: string, file: string): boolean {
  const relative = path.relative(directory, file)
  return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))
}

export function registerPonoStoreIpc(
  ipc: Pick<IpcMain, 'handle'>, opts: Options
): (cause: 'account' | 'profile') => void {
  let previews = new WeakMap<WebContents, Preview>()
  const selections = new WeakMap<WebContents, Selection>()
  const versions = new WeakMap<WebContents, { fingerprint: string; generation: number }>()
  let active: { owner: WebContents; controller: AbortController; mode: Mode } | undefined
  const unavailable = () => fail('scope-unavailable', 'This member workspace is locked. Choose the local profile or explicitly select the signed-in member workspace.')
  const stale = () => fail('scope-changed', 'Your local workspace changed. Refresh before trying again.')
  const allowed = (event: IpcMainInvokeEvent) => opts.isWindowTrusted(event) && mainDocumentAllowed(event, opts.expectedUrl)
  const modeSelection = (owner: WebContents): Selection => selections.get(owner) ?? { mode: 'local', generation: 0 }
  const statusUnavailable: ScopeStatus = { available: false, signedIn: false, mode: 'local', memberAvailable: false, generation: 0 }

  function currentScope(owner: WebContents): Scope | null {
    const profile = opts.getProfile()
    if (!profile.profile || profile.profile.length > 512 || !integer(profile.profileGeneration, 0)) return null
    const selection = modeSelection(owner)
    if (selection.mode === 'local') return {
      ...profile, key: 'local-offline', signedIn: false, generation: 0,
      mode: 'local', selectionGeneration: selection.generation
    }
    const member = selection.member
    const identity = opts.getIdentity()
    if (!member || !identity?.signedIn || member.key !== identity.key || member.generation !== identity.generation ||
        member.profile !== profile.profile || member.profileGeneration !== profile.profileGeneration) return null
    return { ...identity, ...profile, mode: 'member', selectionGeneration: selection.generation }
  }

  function status(owner: WebContents): ScopeStatus {
    const chosen = modeSelection(owner)
    const identity = opts.getIdentity()
    const memberAvailable = identity?.signedIn === true && scopeKey.test(identity.key)
    const scope = currentScope(owner)
    // The renderer gets a neutral serial, never the account key or profile.
    // Auth availability changing in local mode leaves the workspace unchanged.
    const fingerprint = scope
      ? JSON.stringify([scope.mode, scope.key, scope.generation, scope.profile, scope.profileGeneration, scope.selectionGeneration])
      : JSON.stringify([chosen.mode, chosen.generation, 'locked'])
    const prior = versions.get(owner)
    const generation = prior ? prior.generation + Number(prior.fingerprint !== fingerprint) : 0
    versions.set(owner, { fingerprint, generation })
    return { available: Boolean(scope), signedIn: memberAvailable, mode: chosen.mode, memberAvailable, generation }
  }

  ipc.handle('hermes:pono-store:scope', event =>
    allowed(event) ? status(event.sender) : statusUnavailable)

  ipc.handle('hermes:pono-store:select-scope', (event, rawMode: unknown) => {
    if (!allowed(event)) return statusUnavailable
    if (rawMode !== 'local' && rawMode !== 'member') return status(event.sender)
    const current = modeSelection(event.sender)
    const proposed: Selection = { mode: rawMode, generation: current.generation + 1 }
    if (rawMode === 'member') {
      const identity = opts.getIdentity()
      if (!identity?.signedIn || !scopeKey.test(identity.key)) return status(event.sender)
      proposed.member = { ...identity, ...opts.getProfile() }
    }
    if (current.mode === rawMode && currentScope(event.sender)) return status(event.sender)
    // Scope replacement cannot carry a dialog's file grant or an in-flight
    // result across accounts, profiles or local/member mode.
    selections.set(event.sender, proposed)
    previews.delete(event.sender)
    if (active?.owner === event.sender) active.controller.abort()
    opts.notifySelectionChange(event.sender)
    return status(event.sender)
  })

  const execute = async (event: IpcMainInvokeEvent, raw: unknown, command: Command): Promise<Analysis> => {
    if (!allowed(event)) return fail('not-allowed', 'Open the main PonoTrading workspace to manage local records.')
    if (active) return fail('busy', 'Wait for the current local workspace action to finish.')
    const payload = object(raw)
    const kind = domainKind(payload?.kind)
    if (!kind || !payload) return fail('invalid-options', 'Choose Journal, Expenses or Income.')
    const current = status(event.sender)
    if (payload.scopeGeneration !== current.generation) return stale()
    const scope = currentScope(event.sender)
    if (!scope || !scopeKey.test(scope.key)) return unavailable()

    const fields = ['--kind=' + kind]
    let calendar: ReturnType<typeof calendarArgs> = null
    if (command === 'calendar') {
      calendar = calendarArgs(payload.calendar)
      if (kind !== 'trade' || !calendar || Object.keys(payload).some(k => !['kind', 'scopeGeneration', 'calendar'].includes(k))) {
        return fail('invalid-options', 'Choose a Journal month and its UTC or Eastern Time close-date basis.')
      }
      fields.push('--month=' + calendar.month, '--basis=' + calendar.basis)
      if (calendar.day !== undefined) {
        fields.push('--day=' + calendar.day, '--account-label=' + calendar.account,
          '--currency=' + calendar.currency, '--offset=' + calendar.offset, '--identity=' + calendar.identity)
      }
    }
    if (command === 'analytics') {
      const { start, end } = payload
      if (kind === 'income' || Object.keys(payload).some(key => !['kind', 'scopeGeneration', 'start', 'end'].includes(key)) ||
          (kind === 'trade' && (Object.hasOwn(payload, 'start') || Object.hasOwn(payload, 'end')))) {
        return fail('invalid-options', 'Choose the local trade journal or business ledger report.')
      }
      if ((start !== undefined && !ledgerDate(start)) || (end !== undefined && !ledgerDate(end)) ||
          (typeof start === 'string' && typeof end === 'string' && start > end)) {
        return fail('invalid-options', 'Choose valid start and end dates in order.')
      }
      if (start !== undefined) fields.push('--start=' + start)
      if (end !== undefined) fields.push('--end=' + end)
    }
    let input: string | undefined
    let nt8: Args | undefined
    if (Object.hasOwn(payload, 'nt8')) {
      const parsed = nt8Options(payload.nt8)
      if (command !== 'preview-import' || kind !== 'trade' || !parsed) {
        return fail('invalid-options', 'Choose the NinjaTrader CSV report settings for Journal preview.')
      }
      nt8 = parsed
    }
    if (command === 'list') {
      const limit = payload.limit ?? 100
      const offset = payload.offset ?? 0
      if (!integer(limit, 1, 500) || !integer(offset, 0)) return fail('invalid-options', 'Choose a valid records page.')
      fields.push('--limit=' + limit, '--offset=' + offset)
    }
    if (command === 'create' || command === 'update') {
      const record = recordInput(payload.record, kind)
      if (!record) return fail('invalid-record', 'Check the local record fields.')
      input = JSON.stringify(record)
    }
    if (command === 'update' || command === 'delete') {
      if (typeof payload.id !== 'string' || !id.test(payload.id) || !integer(payload.revision, 1)) {
        return fail('invalid-record', 'Refresh the record before editing or deleting it.')
      }
      fields.push('--id=' + payload.id, '--revision=' + payload.revision)
    }

    const controller = new AbortController()
    active = { owner: event.sender, controller, mode: scope.mode }
    const stop = () => controller.abort()
    const stillCurrent = () => {
      if (controller.signal.aborted || !allowed(event)) return false
      const now = currentScope(event.sender)
      return now !== null && matchesScope(scope, now)
    }
    event.sender.once('destroyed', stop)
    let stagedDirectory: string | undefined
    let stagedCsv: string | undefined
    let inputGrant: FileGrant | undefined
    let destination: string | undefined
    try {
      if (command === 'preview-import') {
        previews.delete(event.sender)
        const selected = await opts.importPick(event)
        if (!stillCurrent()) return stale()
        if (!selected) return fail('cancelled', 'No CSV selected.')
        inputGrant = (await readSelection(selected, fileLimit)) ?? undefined
        if (inputGrant?.format !== 'csv') return fail('invalid-file', 'Choose a normalized local CSV no larger than 64 MiB.')
      }
      if (command === 'import-csv') {
        const preview = previews.get(event.sender)
        previews.delete(event.sender)
        if (!preview || preview.kind !== kind || !matchesScope(preview.scope, scope) ||
            payload.token !== preview.grant.token || Date.now() >= preview.grant.expires) {
          return fail('selection-expired', 'Preview the CSV again before importing.')
        }
        inputGrant = preview.grant
        nt8 = preview.nt8
      }

      const runtime = await opts.runtime()
      if (!stillCurrent()) return stale()
      if (!runtime || !path.isAbsolute(runtime.python)) return fail('runtime', 'Local Python is not configured for this desktop build.')
      const dataRoot = opts.dataRoot()
      if (!allowedLocalPath(dataRoot)) return fail('file-unavailable', 'The local workspace path is unavailable.')

      if (command === 'export-csv') {
        const selected = await opts.exportPick(event, kind)
        if (!stillCurrent()) return stale()
        if (!selected) return fail('cancelled', 'No export location selected.')
        destination = (await newCsvName(selected)) ?? undefined
        if (!destination || within(dataRoot, destination)) return fail('invalid-file', 'Choose a new CSV outside the private workspace folder.')
        try {
          await lstat(destination)
          return fail('export-exists', 'That CSV already exists. Choose a new filename.')
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        }
        if (!stillCurrent()) return stale()
        stagedDirectory = await mkdtemp(path.join(path.dirname(destination), '.pono-export-'))
        stagedCsv = path.join(stagedDirectory, 'export.csv')
        fields.push('--file=' + stagedCsv)
      }
      if (inputGrant) {
        if (!await unchanged(inputGrant)) return fail('file-changed', 'The CSV changed. Preview it again before importing.')
        fields.push('--file=' + inputGrant.file, '--origin=local')
        if (nt8) fields.push('--nt8-options=' + JSON.stringify(nt8))
      }
      if (!stillCurrent()) return stale()

      // Profile name is not shipped to the renderer or child, only its local
      // workspace key. The account key never carries the OAuth token.
      const workspace = 'desktop-profile-' + createHash('sha256').update(scope.profile).digest('hex')
      const result = await runLocalJson({
        runtime, script: opts.script(),
        args: ['--data-root=' + dataRoot, '--account-id=' + scope.key, '--workspace-id=' + workspace, command, ...fields],
        input, signal: controller.signal, ms: 60_000, limit: 4 * 1024 * 1024, failure: (rawError) => {
          if (nt8 && /Ambiguous or nonexistent NT8 local time/i.test(rawError)) {
            return fail('invalid-record', 'An entry or exit falls in an ambiguous or missing local hour. Put an explicit UTC offset in that timestamp.')
          }
          if (nt8 && /stable trade ID/i.test(rawError)) {
            return fail('invalid-record', 'Use a distinct stable trade ID per closed segment within each account. Trade number is not a stable ID.')
          }
          if (calendar && /Eastern Time zone data is unavailable/i.test(rawError)) {
            return fail('calendar-zone', 'Eastern Time zone data is unavailable. Choose UTC or install Python tzdata.')
          }
          if (calendar && /too many analytics groups/i.test(rawError)) {
            return fail('calendar-limit', 'This month exceeds the 100 account/currency group limit. No partial report is shown.')
          }
          const classified = classifyFailure(rawError)
          return nt8 && classified.error.code === 'invalid-record'
            ? fail('invalid-record', 'Check the NinjaTrader Trades columns, selected time and fee settings, and exact decimal cells.')
            : classified
        },
        trustedSiblingImport: true
      })
      if (!stillCurrent()) return stale()
      if (!result.ok) return result
      if (calendar) {
        const report = calendarWire(result.result, calendar)
        return report ? { ok: true, result: report } : fail('invalid-output', 'Journal calendar result did not match your request.')
      }
      const wire = sanitizeResult(command, kind, result.result)
      if (!wire.ok) return wire
      if (command === 'analytics' && kind === 'expense') {
        const range = object(wire.result.date_range)
        if ((range?.start ?? undefined) !== payload.start || (range?.end ?? undefined) !== payload.end) {
          return fail('invalid-output', 'The report did not match the requested date range.')
        }
      }

      if (command === 'preview-import' && inputGrant) {
        if (!await unchanged(inputGrant)) return fail('file-changed', 'The CSV changed. Preview it again before importing.')
        if (!stillCurrent()) return stale()
        if (nt8 && wire.result.unmapped !== 0) {
          return { ok: true, result: wire.result }
        }
        previews.set(event.sender, { grant: inputGrant, scope, kind, nt8 })
        return { ok: true, result: { ...wire.result, token: inputGrant.token } }
      }
      if (destination && stagedCsv) {
        // Same-folder staging plus hard link publishes a complete file
        // atomically, and cannot overwrite even if another process races us.
        const info = await lstat(stagedCsv)
        if (!info.isFile() || !stillCurrent()) return stale()
        await link(stagedCsv, destination)
      }
      return stillCurrent() ? wire : stale()
    } catch (error) {
      if (!stillCurrent()) return stale()
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        return fail('export-exists', 'That CSV already exists. Choose a new filename.')
      }
      return fail('local-store', 'The local workspace operation could not finish. Check access and try again.')
    } finally {
      if (stagedCsv) await unlink(stagedCsv).catch(() => undefined)
      if (stagedDirectory) await rmdir(stagedDirectory).catch(() => undefined)
      if (active?.controller === controller) active = undefined
      event.sender.removeListener('destroyed', stop)
    }
  }
  // Prop accounts are part of the same selected local/member workspace.
  // The renderer cannot choose a script, data root, account or profile.
  ipc.handle('hermes:pono-store:prop', async (event, raw): Promise<Analysis> => {
    if (!allowed(event) || !opts.propScript) return fail('not-allowed', 'Open the main PonoTrading workspace to manage prop accounts.')
    if (active) return fail('busy', 'Wait for the current local workspace action to finish.')
    const payload = object(raw)
    const request = payload && propCommand(payload)
    if (!payload || !request) return fail('invalid-options', 'Choose a supported prop account action and valid fields.')
    const current = status(event.sender)
    if (payload.scopeGeneration !== current.generation) return stale()
    const scope = currentScope(event.sender)
    if (!scope || !scopeKey.test(scope.key)) return unavailable()
    const controller = new AbortController()
    active = { owner: event.sender, controller, mode: scope.mode }
    const stop = () => controller.abort()
    const stillCurrent = () => {
      if (controller.signal.aborted || !allowed(event)) return false
      const now = currentScope(event.sender)
      return now !== null && matchesScope(scope, now)
    }
    event.sender.once('destroyed', stop)
    try {
      const runtime = await opts.runtime()
      if (!stillCurrent()) return stale()
      if (!runtime || !path.isAbsolute(runtime.python)) return fail('runtime', 'Local Python is not configured for this desktop build.')
      const dataRoot = opts.dataRoot()
      if (!allowedLocalPath(dataRoot)) return fail('file-unavailable', 'The local workspace path is unavailable.')
      const workspace = 'desktop-profile-' + createHash('sha256').update(scope.profile).digest('hex')
      const result = await runLocalJson({
        runtime, script: opts.propScript(),
        args: ['--data-root=' + dataRoot, '--account-id=' + scope.key, '--workspace-id=' + workspace, request.command, ...request.fields],
        input: request.input, signal: controller.signal, ms: 60_000, limit: 9 * 1024 * 1024,
        failure: classifyFailure, trustedSiblingImport: true
      })
      if (!stillCurrent()) return stale()
      return result.ok ? { ok: true, result: onlyFields(result.result, request.outputKeys) } : result
    } catch {
      return stillCurrent() ? fail('local-store', 'The local prop account action could not finish.') : stale()
    } finally {
      if (active?.controller === controller) active = undefined
      event.sender.removeListener('destroyed', stop)
    }
  })
  ipc.handle('hermes:pono-store:analytics', (event, raw) => {
    const payload = object(raw)
    return execute(event, raw, payload && Object.hasOwn(payload, 'calendar') ? 'calendar' : 'analytics')
  })
  ipc.handle('hermes:pono-store:list', (event, raw) => execute(event, raw, 'list'))
  ipc.handle('hermes:pono-store:create', (event, raw) => execute(event, raw, 'create'))
  ipc.handle('hermes:pono-store:update', (event, raw) => execute(event, raw, 'update'))
  ipc.handle('hermes:pono-store:delete', (event, raw) => execute(event, raw, 'delete'))
  ipc.handle('hermes:pono-store:preview-import', (event, raw) => execute(event, raw, 'preview-import'))
  ipc.handle('hermes:pono-store:confirm-import', (event, raw) => execute(event, raw, 'import-csv'))
  ipc.handle('hermes:pono-store:export', (event, raw) => execute(event, raw, 'export-csv'))
  return cause => {
    // A local-profile action does not depend on an account session. App
    // profile switches invalidate both; auth transitions invalidate only an
    // active member action. Member preview tokens still face scope rechecks.
    if (cause === 'profile') previews = new WeakMap()
    if (active && (cause === 'profile' || active.mode === 'member')) active.controller.abort()
  }
}
