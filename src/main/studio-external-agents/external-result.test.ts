import { randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { openCollaborationDatabase } from '../collaboration-kernel/collaboration-kernel-database'
import { ExternalTaskStore, externalHash } from './external-task-store'
import { ExternalResultIngest } from './external-result-ingest'
import { externalRequestHandler, startExternalResultListener } from './external-result-listener'
import { isTailnetAddress, tailscaleAddress } from './external-tailnet'

const closers: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const close of closers.splice(0).toReversed()) {
    await close()
  }
})
function fixture(parameters: unknown = {}) {
  let time = 1_800_000_000_000
  const db = openCollaborationDatabase(':memory:')
  closers.push(() => db.close())
  const events: unknown[] = []
  const store = new ExternalTaskStore(
    db,
    (event) => events.push(event),
    () => time
  )
  const task = store.create({ requestedBy: 'operator', ticketId: 'ticket', task: 'read only' })
  const token = randomBytes(32).toString('base64url')
  store.transition(task.requestId, ['queued'], 'sending', 'external_sending', {
    tokenHash: externalHash(token)
  })
  const ingest = new ExternalResultIngest(store, () => parameters)
  return {
    store,
    ingest,
    task,
    token,
    events,
    advance: (ms: number) => {
      time += ms
    }
  }
}
const body = Buffer.from(
  JSON.stringify({ status: 'completed', summary: 'done', content: 'report' })
)

describe('external result admission', () => {
  it('hashes the original bytes and admits identical replays only once', () => {
    const f = fixture()
    expect(f.ingest.result(f.task.requestId, 'bad', body)).toBe(401)
    expect(f.ingest.result(f.task.requestId, f.token, body)).toBe(200)
    expect(f.ingest.result(f.task.requestId, f.token, body)).toBe(200)
    expect(
      f.ingest.result(f.task.requestId, f.token, Buffer.concat([body, Buffer.from(' ')]))
    ).toBe(409)
    expect(f.events).toHaveLength(3)
    expect(JSON.stringify(f.store.get(f.task.requestId))).not.toContain(f.token)
  })
  it('rejects late, oversized and cancelled results without overwriting decisions', () => {
    const f = fixture({ externalTokenGraceHours: 0, externalResultMaxBytes: 10 })
    expect(f.ingest.result(f.task.requestId, f.token, body)).toBe(413)
    f.store.transition(f.task.requestId, ['sending'], 'cancelled', 'operator_cancelled')
    expect(f.ingest.result(f.task.requestId, f.token, Buffer.from('{}'))).toBe(409)
    f.advance(31 * 60_000)
    expect(f.ingest.result(f.task.requestId, f.token, body)).toBe(410)
  })
  it('decodes UTF-16 and strips bidi/control characters and unsafe artifact URLs', () => {
    const f = fixture()
    const bytes = Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from(
        JSON.stringify({
          status: 'completed',
          summary: '\u202edone\u0000',
          content: 'report',
          artifacts: [
            { name: 'safe', url: 'https://example.com/result' },
            { name: 'bad', url: 'file:///secret' }
          ]
        }),
        'utf16le'
      )
    ])
    expect(f.ingest.result(f.task.requestId, f.token, bytes)).toBe(200)
    expect(f.store.get(f.task.requestId)?.result).toEqual({
      status: 'completed',
      summary: 'done',
      content: 'report',
      artifacts: [{ name: 'safe', url: 'https://example.com/result' }]
    })
  })
  it.each(['127.0.0.1', '0.0.0.0', '192.168.0.1', '100.63.255.255', '100.128.0.0'])(
    'rejects non-tailnet address %s',
    (ip) => {
      expect(isTailnetAddress(ip)).toBe(false)
    }
  )
  it('supports Tailscale IPv4, mapped IPv4 and IPv6 only', () => {
    for (const ip of ['100.64.0.1', '100.127.255.255', '::ffff:100.64.0.1', 'fd7a:115c:a1e0::1']) {
      expect(isTailnetAddress(ip)).toBe(true)
    }
  })
  it('never binds without a valid tailnet address or an allowed node', async () => {
    const f = fixture()
    let binds = 0
    const deps = {
      ingest: f.ingest,
      allowedNode: () => 'bot',
      parameters: () => ({}),
      listen: async (_server: Server, _port: number, host: string) => {
        binds++
        expect(host).toBe('100.64.0.1')
      }
    }
    expect(
      await startExternalResultListener({ ...deps, command: async () => '127.0.0.1' })
    ).toBeNull()
    expect(
      await startExternalResultListener({
        ...deps,
        command: async () => {
          throw new Error('offline')
        }
      })
    ).toBeNull()
    const result = await startExternalResultListener({ ...deps, command: async () => '100.64.0.1' })
    expect(result?.address).toBe('100.64.0.1')
    expect(binds).toBe(1)
    result?.server.close()
    expect(await tailscaleAddress(async () => '0.0.0.0')).toBeNull()
  })
  it('checks tailnet source, whois, token, content type and size over real HTTP', async () => {
    const f = fixture({ externalResultMaxBytes: 1000 })
    let peer = '127.0.0.1'
    let node = 'bot'
    const handler = externalRequestHandler({
      ingest: f.ingest,
      allowedNode: () => 'bot',
      parameters: () => ({ externalResultMaxBytes: 1000 }),
      command: async () => JSON.stringify({ Node: { ComputedName: node } })
    })
    const server = createServer((req, res) => {
      Object.defineProperty(req.socket, 'remoteAddress', { configurable: true, value: peer })
      handler(req, res)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    closers.push(
      () =>
        new Promise<void>((resolve) => {
          server.close(() => resolve())
          server.closeAllConnections()
        })
    )
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('test server has no port')
    }
    const url = `http://127.0.0.1:${address.port}/v1/external/tasks/${f.task.requestId}`
    const send = (token = f.token, bytes: string = body.toString(), type = 'application/json') =>
      fetch(`${url}/result`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': type },
        body: bytes
      })
    expect((await send()).status).toBe(403)
    peer = '100.64.0.2'
    node = 'other'
    expect((await send()).status).toBe(403)
    node = 'bot'
    expect((await send(randomBytes(32).toString('base64url'))).status).toBe(401)
    expect((await fetch(url, { headers: { authorization: `Bearer ${f.token}` } })).status).toBe(200)
    expect((await send(f.token, '{}', 'text/plain')).status).toBe(415)
    expect((await send(f.token, 'x'.repeat(1001))).status).toBe(413)
    expect((await send()).status).toBe(200)
    expect((await send()).status).toBe(200)
    expect((await send(f.token, `${body.toString()} `)).status).toBe(409)
    f.advance(25 * 3_600_000)
    expect((await send()).status).toBe(410)
    expect((await fetch(`${url}/other`)).status).toBe(404)
  })
})
