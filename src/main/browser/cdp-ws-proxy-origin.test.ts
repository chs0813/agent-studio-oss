import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { request } from 'node:http'
import WebSocket from 'ws'
import { CdpWsProxy } from './cdp-ws-proxy'
import {
  connect,
  createMockWebContents,
  sendAndReceive,
  type MockWebContents
} from './cdp-ws-proxy-test-harness'

vi.mock('electron', () => ({
  webContents: { fromId: vi.fn() }
}))

function rejectedUpgradeStatus(endpoint: string, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(endpoint, { headers })
    ws.on('open', () => {
      ws.close()
      reject(new Error('handshake was accepted'))
    })
    ws.on('unexpected-response', (_req, res) => {
      resolve(res.statusCode ?? 0)
      ws.terminate()
    })
    ws.on('error', () => {})
  })
}

function httpStatus(url: string, headers: Record<string, string> = {}): Promise<number> {
  return new Promise((resolve, reject) => {
    const target = new URL(url)
    const req = request(
      { host: target.hostname, port: target.port, path: target.pathname, headers },
      (res) => {
        res.resume()
        resolve(res.statusCode ?? 0)
      }
    )
    req.on('error', reject)
    req.end()
  })
}

describe('CdpWsProxy loopback request guard', () => {
  let mock: MockWebContents
  let proxy: CdpWsProxy
  let endpoint: string

  beforeEach(async () => {
    mock = createMockWebContents()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mock implements every WebContents member the proxy calls.
    proxy = new CdpWsProxy(mock.webContents as never)
    endpoint = await proxy.start()
  })

  afterEach(async () => {
    await proxy.stop()
  })

  it('rejects a websocket upgrade that carries a browser Origin', async () => {
    expect(await rejectedUpgradeStatus(endpoint, { Origin: 'https://evil.example' })).toBe(403)
  })

  it('rejects a websocket upgrade whose Host is not loopback (DNS rebinding)', async () => {
    expect(await rejectedUpgradeStatus(endpoint, { Host: 'rebound.example' })).toBe(403)
  })

  it('rejects a websocket upgrade without the proxy token', async () => {
    const bare = endpoint.replace(/\/[\da-f]{64}$/, '')
    expect(await rejectedUpgradeStatus(bare, {})).toBe(404)
    expect(await rejectedUpgradeStatus(`${bare}/wrong-token`, {})).toBe(404)
  })

  it('answers discovery over HTTP only for loopback requests with the token', async () => {
    const base = endpoint.replace('ws://', 'http://')
    expect(await httpStatus(`${base}/json/version`)).toBe(200)
    expect(await httpStatus(`${base}/json/version`, { Origin: 'https://evil.example' })).toBe(403)
    expect(await httpStatus(`${base}/json/version`, { Host: 'rebound.example' })).toBe(403)
    expect(await httpStatus(base.replace(/\/[\da-f]{64}$/, '/json/version'))).toBe(404)
  })

  it('advertises the token endpoint in discovery responses', async () => {
    const base = endpoint.replace('ws://', 'http://')
    const body = await new Promise<string>((resolve, reject) => {
      const target = new URL(`${base}/json/version`)
      request({ host: target.hostname, port: target.port, path: target.pathname }, (res) => {
        let text = ''
        res.on('data', (chunk) => (text += chunk))
        res.on('end', () => resolve(text))
      })
        .on('error', reject)
        .end()
    })
    expect(JSON.parse(body).webSocketDebuggerUrl).toBe(endpoint)
  })

  it('keeps the automation client connected when a web page tries to take over', async () => {
    const client = await connect(endpoint)
    await rejectedUpgradeStatus(endpoint, { Origin: 'https://evil.example' })

    mock.webContents.debugger.sendCommand.mockResolvedValueOnce({ ok: true })
    const response = await sendAndReceive(client, { id: 7, method: 'DOM.getDocument' })

    expect(response.result).toEqual({ ok: true })
    client.close()
  })
})
