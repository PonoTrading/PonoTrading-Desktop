import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { lstat, realpath } from 'node:fs/promises'
import path from 'node:path'

import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron'

type Format = 'csv' | 'parquet' | 'txt'
type Vendor = 'normalized' | 'tradingview' | 'ninjatrader-minute'
export type Failure = { ok: false; error: { code: string; message: string } }
export type Analysis = { ok: true; result: Record<string, unknown> } | Failure
type Selection = { ok: true; selection: { token: string; name: string; format: Format } } | Failure
type FileIdentity = { dev: bigint; ino: bigint; size: bigint; mtimeNs: bigint; ctimeNs: bigint }
export type FileGrant = { token: string; file: string; format: Format; expires: number; identity: FileIdentity }
export type Runtime = { python: string; sitePackages?: string }
type NativePicker = (event: IpcMainInvokeEvent) => Promise<string | null>

const timeoutMs = 90_000
const maxOutputBytes = 512 * 1024
const maxInputBytes = 2n * 1024n * 1024n * 1024n
const grantLifetimeMs = 15 * 60_000
const dateTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/
const symbolName = /^[A-Za-z0-9][A-Za-z0-9._:/!-]{0,31}$/
const sourceName = /^[\p{L}\p{N}][\p{L}\p{N} ._:/+()-]{0,79}$/u

export function fail(code: string, message: string): Failure {
  return { ok: false, error: { code, message } }
}

export function sameAppDocument(senderUrl: string, expectedUrl: string): boolean {
  try {
    const normalized = (href: string) => {
      const url = new URL(href)
      if (url.username || url.password) return null
      url.search = ''
      url.hash = ''
      return url.href
    }
    const expected = normalized(expectedUrl)
    return Boolean(expected && normalized(senderUrl) === expected)
  } catch {
    return false
  }
}

export function allowedLocalPath(file: string): boolean {
  // Refuse UNC/device paths (including WSL shares) and non-local drive-relative paths.
  // A mounted volume selected explicitly in the native picker is still an OS file.
  return path.isAbsolute(file) && !/^[\\/]{2}/.test(file)
}

export function sameFile(a: FileIdentity, b: FileIdentity): boolean {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs
}

export async function readSelection(file: string, fileMax = maxInputBytes): Promise<FileGrant | null> {
  if (!allowedLocalPath(file)) return null
  const format = path.extname(file).toLowerCase().slice(1)
  if (format !== 'csv' && format !== 'parquet' && format !== 'txt') return null
  const identity = await lstat(file, { bigint: true })
  if (!identity.isFile() || identity.isSymbolicLink() || identity.size > fileMax) return null
  const resolved = await realpath(file)
  if (!allowedLocalPath(resolved) || path.extname(resolved).toLowerCase() !== '.' + format) return null
  return { token: randomUUID(), file: resolved, format, expires: Date.now() + grantLifetimeMs, identity }
}

const vendorSymbolName = /^[A-Za-z0-9][A-Za-z0-9._:/!& +\-]{0,95}$/
const timezoneName = /^[A-Za-z0-9_+\-]+(?:\/[A-Za-z0-9_+\-]+)*$/
// Only known script files are executed. This fixed runner permits the adapter
// to import its sibling bars.py while retaining Python isolated mode.
const trustedSkillRunner =
  'import os, runpy, sys; script = sys.argv[1]; sys.argv = sys.argv[1:]; sys.path.insert(0, os.path.dirname(script)); runpy.run_path(script, run_name="__main__")'

export function buildBarsOptions(raw: unknown): { token: string; vendor: Vendor; args: string[] } | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const {
    token, symbol, source, seconds, level, start, end, vendor = 'normalized',
    timezone, timeLabel, closedPolicy, priceType, volumeColumn
  } = raw as Record<string, unknown>
  if (typeof token !== 'string' || token.length !== 36) return null
  if (vendor !== 'normalized' && vendor !== 'tradingview' && vendor !== 'ninjatrader-minute') return null
  if (typeof symbol !== 'string' || symbol.trim() !== symbol || !(vendor === 'normalized' ? symbolName : vendorSymbolName).test(symbol)) return null
  const args = ['--symbol=' + symbol]
  if (vendor === 'normalized') {
    if (typeof source !== 'string' || !sourceName.test(source) || source.trim() !== source) return null
    if ([timezone, timeLabel, closedPolicy, priceType, volumeColumn].some(value => value !== undefined)) return null
    args.push('--source=' + source)
  } else {
    args.push('--vendor=' + vendor)
    if (vendor === 'tradingview') {
      if (priceType !== undefined || (timeLabel !== 'start' && timeLabel !== 'end') ||
          (closedPolicy !== 'confirmed-closed' && closedPolicy !== 'drop-last') ||
          (timeLabel === 'end' && seconds === undefined)) return null
      args.push('--time-label=' + timeLabel, '--' + closedPolicy)
      if (timezone !== undefined) {
        if (typeof timezone !== 'string' || timezone.length > 90 || !timezoneName.test(timezone)) return null
        args.push('--timezone=' + timezone)
      }
      if (volumeColumn !== undefined) {
        if (typeof volumeColumn !== 'string' || !volumeColumn.trim() || volumeColumn.length > 160 ||
            /[\u0000-\u001f\u007f]/.test(volumeColumn)) return null
        args.push('--volume-column=' + volumeColumn.trim())
      }
    } else {
      if ([timezone, timeLabel, closedPolicy, volumeColumn].some(value => value !== undefined) ||
          (priceType !== 'last' && priceType !== 'bid' && priceType !== 'ask') ||
          (seconds !== undefined && seconds !== 60)) return null
      args.push('--price-type=' + priceType)
    }
  }
  if (seconds !== undefined) {
    if (typeof seconds !== 'number' || !Number.isInteger(seconds) || seconds < 1 || seconds > 86_400) return null
    args.push('--seconds=' + seconds)
  }
  if (level !== undefined) {
    if (typeof level !== 'number' || !Number.isFinite(level)) return null
    args.push('--level=' + level)
  }
  if (start !== undefined || end !== undefined) {
    if (typeof start !== 'string' || typeof end !== 'string' ||
        (seconds === undefined && vendor !== 'ninjatrader-minute') || !dateTime.test(start) || !dateTime.test(end)) return null
    if (!Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end)) || Date.parse(start) >= Date.parse(end)) return null
    args.push('--start=' + start, '--end=' + end)
  }
  return { token, args, vendor }
}

function parseChildFailure(stderr: string): Failure {
  // No raw subprocess output crosses IPC: Python and filesystem errors may
  // contain private paths or arbitrary input text.
  if (/requires (pyarrow|the optional)|optional pyarrow dependency|pyarrow (is required|is not installed)|no module named .?pyarrow/i.test(stderr)) {
    return fail('parquet-runtime', 'Parquet needs PyArrow in the local analysis Python runtime. CSV works without it.')
  }
  if (/unknown IANA|needs an explicit IANA|ambiguous or nonexistent DST/i.test(stderr)) {
    return fail('vendor-timezone', 'Check the time zone. On Windows, IANA support may need tzdata; explicit UTC offsets avoid ambiguous local times.')
  }
  if (/expected TradingView chart CSV headers|expected native Minute UTC|not minute-aligned|native Minute volume/i.test(stderr)) {
    return fail('invalid-vendor-export', 'The file does not match the chosen TradingView chart CSV or NinjaTrader Minute export format.')
  }
  if (/date-only and numeric epoch|strictly chronological|named --volume-column/i.test(stderr)) {
    return fail('invalid-vendor-export', 'Check the export times, chronological row order, or selected volume column.')
  }
  if (/duplicate.*header|repeated.*header|conflicting bars/i.test(stderr)) {
    return fail('invalid-bars', 'The file contains duplicate columns or conflicting bars. Check the file and try again.')
  }
  if (/missing|required column|invalid.*ohlc|mixed instruments|offset|unfinished bar|invalid volume|no bars/i.test(stderr)) {
    return fail('invalid-bars', 'Check the instrument, timestamp offsets, and OHLC columns in this file.')
  }
  return fail('analysis-failed', 'Local analysis could not read this dataset with the selected options.')
}

function processEnv(runtime: Runtime): NodeJS.ProcessEnv {
  // Do not pass provider credentials, profile settings or Python injection
  // variables into a program whose only job is reading a selected dataset.
  const env: NodeJS.ProcessEnv = {}
  for (const key of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  if (runtime.sitePackages) env.PYTHONPATH = runtime.sitePackages
  return env
}

type LocalJsonOptions = {
  runtime: Runtime; script: string; args: string[]; signal: AbortSignal; ms?: number; limit?: number
  failure?: (stderr: string) => Failure
  trustedSiblingImport?: boolean
  input?: string
}

export function runLocalJson({
  runtime, script, args, signal, ms = timeoutMs, limit = maxOutputBytes, failure = parseChildFailure, trustedSiblingImport = false, input
}: LocalJsonOptions): Promise<Analysis> {
  if (signal.aborted) return Promise.resolve(fail('cancelled', 'Analysis stopped.'))
  return new Promise(resolve => {
    let child
    try {
      child = spawn(
        runtime.python,
        [runtime.sitePackages ? '-P' : '-I', '-s', '-B', '-X', 'utf8', ...(trustedSiblingImport ? ['-c', trustedSkillRunner] : []), script, ...args],
        { shell: false, windowsHide: true, cwd: path.dirname(script), env: processEnv(runtime), stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] }
      )
    } catch {
      resolve(fail('runtime', 'The local Python runtime could not start.'))
      return
    }

    if (input !== undefined && child.stdin) {
      // A command may reject validation before reading stdin.
      child.stdin.on('error', () => undefined)
      child.stdin.end(input, 'utf8')
    }

    let bytes = 0
    let stopReason: Failure | undefined
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    const stop = (reason: Failure) => {
      if (stopReason) return
      stopReason = reason
      child.kill('SIGKILL')
    }
    const abort = () => stop(fail('cancelled', 'Analysis stopped.'))
    signal.addEventListener('abort', abort, { once: true })
    const timer = setTimeout(() => stop(fail('timeout', 'Analysis took too long. Try a smaller file or time window.')), ms)
    const collect = (buffer: Buffer[], chunk: Buffer) => {
      if (stopReason) return
      bytes += chunk.length
      if (bytes > limit) {
        stop(fail('output-limit', 'Analysis returned too much output. Try a smaller time window.'))
      } else {
        buffer.push(chunk)
      }
    }

    child.stdout.on('data', (chunk: Buffer) => collect(stdout, chunk))
    child.stderr.on('data', (chunk: Buffer) => collect(stderr, chunk))
    child.on('error', () => { stopReason ??= fail('runtime', 'The local Python runtime could not start.') })
    child.once('close', (code: number | null) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      if (stopReason) return resolve(stopReason)
      if (code !== 0) return resolve(failure(Buffer.concat(stderr).toString('utf8')))
      try {
        const result = JSON.parse(Buffer.concat(stdout).toString('utf8'))
        if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error()
        resolve({ ok: true, result })
      } catch {
        resolve(fail('invalid-output', 'Local analysis did not return a valid report.'))
      }
    })
  })
}

export function runBars({ file, args, ...options }: LocalJsonOptions & { file: string }): Promise<Analysis> {
  return runLocalJson({ ...options, args: [file, ...args] })
}

export function mainDocumentAllowed(event: IpcMainInvokeEvent, expectedUrl: () => string): boolean {
  try {
    const frame = event.senderFrame
    return Boolean(frame && frame === event.sender.mainFrame && sameAppDocument(frame.url, expectedUrl()))
  } catch {
    return false
  }
}

export function registerPonoBarsIpc(
  ipc: Pick<IpcMain, 'handle'>,
  options: {
    expectedUrl: () => string
    pick: NativePicker
    skillDir: () => string
    runtime: () => Promise<Runtime | null>
  }
): void {
  const grants = new WeakMap<WebContents, FileGrant>()
  const picking = new WeakSet<WebContents>()
  let active: { owner: WebContents; controller: AbortController } | undefined

  function permitted(event: IpcMainInvokeEvent) {
    return mainDocumentAllowed(event, options.expectedUrl)
  }

  async function grant(event: IpcMainInvokeEvent, example: boolean): Promise<Selection> {
    if (!permitted(event)) return fail('not-allowed', 'Use the desktop trading workspace to select a file.')
    if (active || picking.has(event.sender)) return fail('busy', 'An analysis or file selection is already running.')
    picking.add(event.sender)
    try {
      const file = example ? path.join(options.skillDir(), 'example.csv') : await options.pick(event)
      if (!file) return fail('cancelled', 'No file selected.')
      if (!permitted(event)) return fail('not-allowed', 'Use the desktop trading workspace to select a file.')
      const selection = await readSelection(file)
      if (!selection) return fail('invalid-file', 'Select a market CSV, Parquet or NinjaTrader Minute TXT file no larger than 2 GiB.')
      grants.set(event.sender, selection)
      return { ok: true, selection: { token: selection.token, name: path.basename(file), format: selection.format } }
    } catch {
      return fail('invalid-file', 'The selected file could not be opened.')
    } finally {
      picking.delete(event.sender)
    }
  }

  ipc.handle('hermes:pono-bars:pick', event => grant(event, false))
  ipc.handle('hermes:pono-bars:example', event => grant(event, true))
  ipc.handle('hermes:pono-bars:cancel', event => {
    if (!permitted(event) || active?.owner !== event.sender) return false
    active.controller.abort()
    return true
  })
  ipc.handle('hermes:pono-bars:analyze', async (event, raw): Promise<Analysis> => {
    if (!permitted(event)) return fail('not-allowed', 'Use the desktop trading workspace to run local analysis.')
    if (active || picking.has(event.sender)) return fail('busy', 'An analysis or file selection is already running.')
    const params = buildBarsOptions(raw)
    if (!params) return fail('invalid-options', 'Check the symbol, vendor options and optional analysis window.')
    const selection = grants.get(event.sender)
    if (!selection || selection.token !== params.token || selection.expires < Date.now()) {
      return fail('selection-expired', 'Choose the dataset again before running analysis.')
    }

    if ((params.vendor === 'normalized' && selection.format === 'txt') ||
        (params.vendor === 'tradingview' && selection.format !== 'csv') ||
        (params.vendor === 'ninjatrader-minute' && selection.format !== 'txt')) {
      return fail('vendor-file-mismatch', 'Use CSV for TradingView, TXT for NinjaTrader Minute, or CSV/Parquet for normalized bars.')
    }

    const controller = new AbortController()
    const stop = () => controller.abort()
    const job = { owner: event.sender, controller }
    active = job
    event.sender.once('destroyed', stop)
    try {
      const vendorImport = params.vendor !== 'normalized'
      const script = path.join(options.skillDir(), 'scripts', vendorImport ? 'import_vendor_bars.py' : 'bars.py')
      const runtime = await options.runtime()
      if (!runtime || !path.isAbsolute(runtime.python)) return fail('runtime', 'Local Python is not configured for this desktop build.')
      const current = await lstat(selection.file, { bigint: true })
      if (!current.isFile() || !sameFile(selection.identity, current) || await realpath(selection.file) !== selection.file) {
        grants.delete(event.sender)
        return fail('file-changed', 'The dataset changed. Re-select it before analyzing.')
      }
      const result = await runBars({
        runtime, script, file: selection.file, args: params.args,
        signal: controller.signal, trustedSiblingImport: vendorImport
      })
      if (result.ok && !sameFile(selection.identity, await lstat(selection.file, { bigint: true }))) {
        grants.delete(event.sender)
        return fail('file-changed', 'The dataset changed during analysis. Re-select it before analyzing.')
      }
      return result
    } catch {
      return fail('file-unavailable', 'The dataset or local Python tool is no longer available.')
    } finally {
      event.sender.removeListener('destroyed', stop)
      if (active === job) active = undefined
    }
  })
}
