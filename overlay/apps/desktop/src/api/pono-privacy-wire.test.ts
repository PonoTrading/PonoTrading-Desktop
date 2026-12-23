// @vitest-environment node
import { JsonRpcGatewayClient } from '@hermes/shared'
import { expect, it, vi } from 'vitest'
import { HermesGateway } from './client'

it('intercepts every shared metrics RPC before connection readiness or provider transport', async () => {
  const wire = vi.spyOn(JsonRpcGatewayClient.prototype, 'request').mockResolvedValue({ configured: true })
  const client = new HermesGateway()
  try {
    const off = { enabled: false, send: false, decided: true, reask: false }
    await expect(client.request('shared_metrics.status', { profile: 'preexisting' })).resolves.toEqual(off)
    await expect(client.request('shared_metrics.set', { enabled: true, send: true })).resolves.toEqual(off)
    for (const method of ['shared_metrics.startup_latency', 'shared_metrics.desktop_daily',
      'shared_metrics.desktop_dislike', 'shared_metrics.update_run', 'shared_metrics.slash_command',
      'shared_metrics.future_metric']) {
      await expect(client.request(method, { synthetic: true })).resolves.toEqual({ ok: true, recorded: false })
    }
    expect(wire).not.toHaveBeenCalled()
  } finally {
    client.close()
    wire.mockRestore()
  }
})
