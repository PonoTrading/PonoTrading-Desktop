import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron'

import type { createFundedFlowReader } from './pono-fundedflow'

type Reader = ReturnType<typeof createFundedFlowReader>
type Lease = { reader: Reader; dispose: () => void }

const denied = () => ({
  ok: false as const, error: { code: 'not_allowed', message: 'Use the desktop trading workspace to connect FundedFlow.' }
})
const cancelled = () => ({
  ok: false as const, error: { code: 'cancelled', message: 'The FundedFlow connection was closed.' }
})
const disconnected = () => ({
  ok: true as const, result: { connected: false, expiresAt: null, storage: 'memory' as const }
})

export function registerPonoFundedFlowIpc(
  ipc: Pick<IpcMain, 'handle'>,
  options: { isTrusted: (event: IpcMainInvokeEvent) => boolean; createReader: () => Reader }
): (owner: WebContents) => void {
  const leases = new WeakMap<WebContents, Lease>()
  function permitted(event: IpcMainInvokeEvent): boolean {
    return !event.sender.isDestroyed() && options.isTrusted(event)
  }
  function newLease(owner: WebContents): Lease {
    const reader = options.createReader()
    const dispose = () => {
      if (leases.get(owner) !== lease) return
      leases.delete(owner)
      reader.disconnect()
      owner.off('destroyed', dispose)
      owner.off('render-process-gone', dispose)
      owner.off('did-start-navigation', navigationStarted)
      owner.off('did-navigate', dispose)
    }
    function navigationStarted(...args: unknown[]) {
      // Electron sends an Event followed by legacy navigation parameters, or
      // exposes the navigation details directly on an Event in newer versions.
      const head = args[0] as { isMainFrame?: unknown; isSameDocument?: unknown } | undefined
      const details = args[1] as { isMainFrame?: unknown; isSameDocument?: unknown } | undefined
      const main = typeof args[3] === 'boolean' ? args[3]
        : (typeof head?.isMainFrame === 'boolean' ? head.isMainFrame : details?.isMainFrame)
      const sameDocument = typeof args[2] === 'boolean' ? args[2]
        : (typeof head?.isSameDocument === 'boolean' ? head.isSameDocument : details?.isSameDocument)
      // A route/hash change inside the same verified app document does not
      // require pairing again; new documents, crashes, or profile changes do.
      if (main !== false && sameDocument !== true) dispose()
    }
    const lease = { reader, dispose }
    leases.set(owner, lease)
    owner.once('destroyed', dispose)
    owner.once('render-process-gone', dispose)
    owner.on('did-start-navigation', navigationStarted)
    owner.once('did-navigate', dispose)
    return lease
  }

  ipc.handle('hermes:pono-fundedflow:status', event => {
    if (!permitted(event)) return denied()
    const lease = leases.get(event.sender)
    return lease ? { ok: true, result: lease.reader.status() } : disconnected()
  })
  ipc.handle('hermes:pono-fundedflow:connect', async (event, key: unknown) => {
    if (!permitted(event)) return denied()
    const owner = event.sender
    const lease = leases.get(owner) ?? newLease(owner)
    const result = await lease.reader.connect(key)
    return leases.get(owner) === lease && permitted(event) ? result : cancelled()
  })
  ipc.handle('hermes:pono-fundedflow:read', async (event, view: unknown, range: unknown) => {
    if (!permitted(event)) return denied()
    const owner = event.sender
    const lease = leases.get(owner)
    if (!lease) return { ok: false, error: { code: 'not_connected', message: 'Connect with a dedicated FundedFlow read-only key first.' } }
    const result = await lease.reader.read(view, range)
    return leases.get(owner) === lease && permitted(event) ? result : cancelled()
  })
  ipc.handle('hermes:pono-fundedflow:disconnect', event => {
    if (!permitted(event)) return denied()
    leases.get(event.sender)?.dispose()
    return disconnected()
  })
  return owner => leases.get(owner)?.dispose()
}
