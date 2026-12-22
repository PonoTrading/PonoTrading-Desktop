import { execFile } from 'node:child_process'
import path from 'node:path'

export const specialistIds = [
  'pono-market-prep', 'pono-quant', 'pono-trade-journal', 'pono-prop-risk', 'pono-business-ledger'
] as const

export type SpecialistId = (typeof specialistIds)[number]
export const isSpecialistId = (value: unknown): value is SpecialistId =>
  typeof value === 'string' && specialistIds.some(id => id === value)

type Runtime = { python: string; root: string; script: string; home: string; sitePackages?: string }
const entry = [
  'import runpy,sys;',
  'root,site,script=sys.argv[1:4];',
  'sys.path[:0]=[p for p in (root,site) if p];',
  'sys.argv=sys.argv[3:]; runpy.run_path(script,run_name="__main__")'
].join(' ')

export function installPonoSpecialist(runtime: Runtime, id: SpecialistId, signal: AbortSignal) {
  return new Promise<{ ok: boolean; state: string }>(resolve => {
    if (!isSpecialistId(id) || signal.aborted ||
        ![runtime.python, runtime.root, runtime.script, runtime.home].every(value => path.isAbsolute(value)) ||
        (runtime.sitePackages && !path.isAbsolute(runtime.sitePackages))) {
      resolve({ ok: false, state: 'unavailable' })
      return
    }
    const env: NodeJS.ProcessEnv = { HERMES_HOME: runtime.home, PYTHONDONTWRITEBYTECODE: '1' }
    for (const key of ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'PATH']) {
      if (process.env[key]) env[key] = process.env[key]
    }
    if (runtime.sitePackages) env.PYTHONPATH = [runtime.root, runtime.sitePackages].join(path.delimiter)
    execFile(runtime.python,
      ['-I', '-B', '-X', 'utf8', '-c', entry, runtime.root, runtime.sitePackages ?? '', runtime.script, '--apply', id],
      { cwd: runtime.root, env, signal, timeout: 80_000, maxBuffer: 32_768, windowsHide: true, shell: false },
      (_error, stdout) => {
        if (!signal.aborted) {
          try {
            const parsed = JSON.parse(stdout)
            if (Array.isArray(parsed) && parsed.length === 1 && parsed[0]?.id === id) {
              const state = parsed[0].state
              if (state === 'created' || state === 'existing' || state === 'created-skills-need-review') {
                resolve({ ok: true, state })
                return
              }
            }
          } catch { /* do not expose stderr, environment or filesystem paths */ }
        }
        resolve({ ok: false, state: 'unavailable' })
      })
  })
}
