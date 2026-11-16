import { createServer } from 'node:http'
import { expect, it, vi } from 'vitest'
import { externalRequestHandler, type AutomationWebhookIngress } from './external-result-listener'

async function withReceiver(
  ingress: AutomationWebhookIngress | undefined,
  run: (url: string) => Promise<void>
) {
  const handler = externalRequestHandler({
    ingest: { authorize: () => ({ code: 401 }), result: () => 401 },
    allowedNode: () => '',
    parameters: () => ({}),
    command: async () => {
      throw new Error('loopback must not query tailnet')
    },
    automationWebhook: ingress
  })
  const server = createServer(handler)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('missing isolated receiver address')
    }
    await run(`http://127.0.0.1:${address.port}/v1/automations/hooks/scout`)
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    })
  }
}

it('keeps the webhook route disabled until a receiver is explicitly composed', async () => {
  await withReceiver(undefined, async (url) => {
    expect((await fetch(url, { method: 'POST' })).status).toBe(404)
  })
})

it('reuses the original bounded receiver while requiring authorization and a strict event envelope', async () => {
  const deliver = vi.fn(async () => ['original-run'])
  const bearer = 'a'.repeat(43)
  await withReceiver({ authorize: (token) => token === bearer, deliver }, async (url) => {
    const request = (body: unknown, token = bearer) =>
      fetch(url, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body)
      })
    expect((await request({ eventId: 'one', occurredAt: 1000 }, 'b'.repeat(43))).status).toBe(401)
    expect((await request({ eventId: 'one', occurredAt: 1000, prompt: 'untrusted' })).status).toBe(
      400
    )
    expect(deliver).not.toHaveBeenCalled()
    const response = await request({ eventId: 'one', occurredAt: 1000 })
    expect(response.status).toBe(202)
    expect(await response.json()).toEqual({ accepted: 1 })
    expect(deliver).toHaveBeenCalledExactlyOnceWith({
      type: 'webhook',
      key: 'scout',
      eventId: 'one',
      occurredAt: 1000
    })
  })
})
