import { lstat, realpath, stat } from 'node:fs/promises'
import path from 'node:path'

import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron'

import {
  type Analysis,
  type Failure,
  type FileGrant,
  type Runtime,
  allowedLocalPath,
  fail,
  mainDocumentAllowed,
  readSelection,
  runLocalJson,
  sameFile
} from './pono-bars-bridge.ts'

type LedgerKind = 'journal' | 'expenses'
type LedgerSelection = { ok: true; selection: { token: string; name: string; format: 'csv' } } | Failure
type ProjectResult = { ok: true; project: { name: string; notebook: string } } | Failure
type FolderGrant = { file: string; dev: bigint; ino: bigint }
const ledgerLimit = 64n * 1024n * 1024n
const projectName = 'Pono Market Research'
const notebookName = 'market-research.ipynb'

function ledgerKind(value: unknown): value is LedgerKind {
  return value === 'journal' || value === 'expenses'
}

function ledgerParams(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const { token, kind, currency } = value as Record<string, unknown>
  if (typeof token !== 'string' || token.length !== 36 || !ledgerKind(kind) ||
      typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) return null
  return { token, kind, currency }
}

function ledgerReport(value: Record<string, unknown>, kind: LedgerKind, currency: string): Analysis {
  const totals = value.totals
  if (value.kind !== kind || value.currency !== currency ||
      typeof value.first_record_date !== 'string' || typeof value.last_record_date !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(value.first_record_date) || !/^\d{4}-\d{2}-\d{2}$/.test(value.last_record_date) ||
      !totals || typeof totals !== 'object' || Array.isArray(totals)) {
    return fail('invalid-output', 'The local ledger tool did not return a valid summary.')
  }
  const { records, ...money } = totals as Record<string, unknown>
  if (typeof records !== 'number' || !Number.isSafeInteger(records) || records < 1 || records > 500_000) {
    return fail('invalid-output', 'The local ledger tool did not return a valid record count.')
  }

  const resultTotals: Record<string, number | string> = { records }
  const keys = kind === 'journal' ? ['gross_pnl', 'fees', 'net_pnl'] : ['expenses']
  for (const key of keys) {
    const amount = money[key]
    if (typeof amount !== 'string' || !/^-?\d{1,20}\.\d{2}$/.test(amount)) {
      return fail('invalid-output', 'The local ledger tool did not return valid totals.')
    }
    resultTotals[key] = amount
  }

  return { ok: true, result: {
    kind, currency,
    first_record_date: value.first_record_date,
    last_record_date: value.last_record_date,
    totals: resultTotals
  } }
}

function ledgerFailure(text: string): Failure {
  if (/currency does not match/i.test(text)) return fail('currency-mismatch', 'The file contains a currency different from the requested currency. No conversion was made.')
  if (/wrong or duplicate normalized csv headers/i.test(text)) return fail('wrong-columns', 'The CSV column names do not match this journal or expense format.')
  if (/invalid or duplicate record id/i.test(text)) return fail('duplicate-record', 'Check for invalid or duplicate record IDs.')
  return fail('invalid-ledger', 'Check the CSV format, dates and amounts before trying again.')
}

async function folderGrant(file: string): Promise<FolderGrant | null> {
  if (!allowedLocalPath(file)) return null
  const info = await lstat(file, { bigint: true })
  if (!info.isDirectory() || info.isSymbolicLink()) return null
  const resolved = await realpath(file)
  if (!allowedLocalPath(resolved)) return null
  const canonicalInfo = await stat(resolved, { bigint: true })
  if (canonicalInfo.dev !== info.dev || canonicalInfo.ino !== info.ino) return null
  return { file: resolved, dev: info.dev, ino: info.ino }
}

function sameFolder(a: FolderGrant | null, b: FolderGrant) {
  return a?.file === b.file && a.dev === b.dev && a.ino === b.ino
}

async function exists(file: string): Promise<boolean> {
  try {
    await lstat(file)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return false
  }
}

export function registerPonoResearchIpc(
  ipc: Pick<IpcMain, 'handle'>,
  options: {
    expectedUrl: () => string
    pick: (event: IpcMainInvokeEvent, directory: boolean) => Promise<string | null>
    ledgerDir: () => string
    notebookDir: () => string
    runtime: () => Promise<Runtime | null>
    openFolder: (file: string) => Promise<string>
  }
): void {
  const files = new WeakMap<WebContents, FileGrant & { kind?: LedgerKind }>()
  const projects = new WeakMap<WebContents, FolderGrant>()
  let active: { owner: WebContents; controller?: AbortController; kind: 'ledger' | 'notebook' | 'pick' } | undefined

  const permitted = (e: IpcMainInvokeEvent) => mainDocumentAllowed(e, options.expectedUrl)
  const denied = () => fail('not-allowed', 'Use the desktop trading workspace for local research.')
  const busy = () => fail('busy', 'Wait for the current selection or local analysis to finish.')

  async function grant(event: IpcMainInvokeEvent, example?: LedgerKind): Promise<LedgerSelection> {
    if (!permitted(event)) return denied()
    if (active) return busy()
    active = { owner: event.sender, kind: 'pick' }
    try {
      const file = example ? path.join(options.ledgerDir(), 'examples', example + '.csv') : await options.pick(event, false)
      if (!file) return fail('cancelled', 'No CSV selected.')
      if (!permitted(event)) return denied()
      const selected = path.extname(file).toLowerCase() === '.csv' ? await readSelection(file, ledgerLimit) : null
      if (!selected || selected.format !== 'csv') return fail('invalid-file', 'Select a regular CSV file no larger than 64 MiB.')
      files.set(event.sender, { ...selected, kind: example })
      return { ok: true, selection: { token: selected.token, name: path.basename(file), format: 'csv' } }
    } catch {
      return fail('invalid-file', 'The selected CSV could not be opened.')
    } finally {
      active = undefined
    }
  }

  ipc.handle('hermes:pono-ledger:pick', event => grant(event))
  ipc.handle('hermes:pono-ledger:example', (event, kind) =>
    ledgerKind(kind) ? grant(event, kind) : fail('invalid-options', 'Choose journal or expenses.'))
  ipc.handle('hermes:pono-ledger:cancel', event => {
    if (!permitted(event) || active?.owner !== event.sender || active.kind !== 'ledger' || !active.controller) return false
    active.controller.abort()
    return true
  })
  ipc.handle('hermes:pono-ledger:analyze', async (event, raw): Promise<Analysis> => {
    if (!permitted(event)) return denied()
    if (active) return busy()
    const params = ledgerParams(raw)
    if (!params) return fail('invalid-options', 'Choose journal or expenses and enter a three-letter currency.')
    const selected = files.get(event.sender)
    if (!selected || selected.token !== params.token || selected.expires < Date.now()) {
      return fail('selection-expired', 'Choose the CSV again before summarizing.')
    }
    if (selected.kind && selected.kind !== params.kind) {
      return fail('invalid-options', 'Choose the sample for the selected ledger type.')
    }
    const controller = new AbortController()
    const stop = () => controller.abort()
    active = { owner: event.sender, controller, kind: 'ledger' }
    event.sender.once('destroyed', stop)
    try {
      const runtime = await options.runtime()
      if (!runtime || !path.isAbsolute(runtime.python)) return fail('runtime', 'Local Python is not configured for this desktop build.')
      const current = await lstat(selected.file, { bigint: true })
      if (!current.isFile() || !sameFile(current, selected.identity) || await realpath(selected.file) !== selected.file) {
        files.delete(event.sender)
        return fail('file-changed', 'The CSV changed. Re-select it before summarizing.')
      }
      const result = await runLocalJson({
        runtime, script: path.join(options.ledgerDir(), 'scripts', 'ledger.py'),
        args: [params.kind, selected.file, '--currency=' + params.currency],
        signal: controller.signal, ms: 30_000, limit: 32 * 1024, failure: ledgerFailure
      })
      if (!result.ok) return result
      if (!sameFile(selected.identity, await lstat(selected.file, { bigint: true }))) {
        files.delete(event.sender)
        return fail('file-changed', 'The CSV changed during analysis. Re-select it before summarizing.')
      }
      return ledgerReport(result.result, params.kind, params.currency)
    } catch {
      return fail('file-unavailable', 'The CSV or local ledger tool is no longer available.')
    } finally {
      event.sender.removeListener('destroyed', stop)
      active = undefined
    }
  })
  ipc.handle('hermes:pono-notebook:create', async (event): Promise<ProjectResult> => {
    if (!permitted(event)) return denied()
    if (active) return busy()
    const controller = new AbortController()
    const stop = () => controller.abort()
    active = { owner: event.sender, controller, kind: 'notebook' }
    event.sender.once('destroyed', stop)
    try {
      const selected = await options.pick(event, true)
      if (!selected) return fail('cancelled', 'No parent folder selected.')
      if (!permitted(event)) return denied()
      const parent = await folderGrant(selected)
      if (!parent) return fail('invalid-folder', 'Choose a regular local parent folder.')
      const destination = path.join(parent.file, projectName)
      if (await exists(destination)) return fail('folder-exists', 'A Pono Market Research folder already exists here. Choose a different parent folder.')
      const runtime = await options.runtime()
      if (!runtime || !path.isAbsolute(runtime.python)) return fail('runtime', 'Local Python is not configured for this desktop build.')
      if (!sameFolder(await folderGrant(parent.file), parent)) return fail('folder-changed', 'The parent folder changed. Select it again.')
      const result = await runLocalJson({
        runtime, script: path.join(options.notebookDir(), 'scripts', 'workbench.py'),
        args: ['create', destination], signal: controller.signal, ms: 15_000, limit: 16 * 1024,
        failure: text => /already exists|file exists/i.test(text)
          ? fail('folder-exists', 'A Pono Market Research folder already exists here. Choose a different parent folder.')
          : fail('create-failed', 'The starter could not be created in this folder. Choose a writable folder.')
      })
      if (!result.ok) return result
      const project = await folderGrant(destination)
      if (!project || result.result.notebook !== notebookName || !await exists(path.join(project.file, notebookName))) {
        return fail('create-failed', 'The notebook starter could not be verified. Check the chosen parent folder.')
      }
      projects.set(event.sender, project)
      return { ok: true, project: { name: projectName, notebook: notebookName } }
    } catch {
      return fail('create-failed', 'The starter could not be created in this folder. Choose a writable folder.')
    } finally {
      event.sender.removeListener('destroyed', stop)
      active = undefined
    }
  })
  ipc.handle('hermes:pono-notebook:open', async event => {
    if (!permitted(event)) return false
    try {
      const project = projects.get(event.sender)
      return Boolean(project && sameFolder(await folderGrant(project.file), project) && (await options.openFolder(project.file)) === '')
    } catch {
      return false
    }
  })
}
