import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import { RoomMcpHttpEndpoint } from './room-mcp-http-endpoint'

const endpoint = new RoomMcpHttpEndpoint()
afterEach(() => endpoint.close())

function toolSet(execute = vi.fn(async () => ({ success: true, text: 'sent' }))) {
  const controller = new AbortController()
  const tools: NativeSessionToolSet = {
    signal: controller.signal,
    namespaceKey: 'room-a',
    definitions: [{ name: 'room_send_message', description: 'ask', inputSchema: {} }],
    execute
  }
  return { tools, controller, execute }
}

async function post(
  spec: { url: string; headers: { value: string }[] },
  body: unknown,
  token?: string
) {
  return fetch(spec.url, {
    method: 'POST',
    headers: {
      Authorization: token ?? spec.headers[0]!.value,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  })
}

describe('RoomMcpHttpEndpoint', () => {
  it('serves the handshake, lists tools and runs a call inside the running turn', async () => {
    const { tools, execute } = toolSet()
    let turn: string | null = 'turn-1'
    const requestOrigin = {
      owner: 'native_chat_queue' as const,
      requestId: 'message',
      attemptId: 'retry'
    }
    const { spec } = await endpoint.register({
      serverName: 'studio_room',
      tools,
      binding: () => ({ agent: 'hermes', sessionId: 's-1' }),
      currentTurnId: () => turn,
      currentRequestOrigin: () => requestOrigin
    })
    expect(spec.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/room-mcp\//)
    const init = await (await post(spec, { jsonrpc: '2.0', id: 1, method: 'initialize' })).json()
    expect(init.result.serverInfo.name).toBe('studio_room')
    expect((await post(spec, { jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(
      202
    )
    const list = await (await post(spec, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).json()
    expect(list.result.tools.map((tool: { name: string }) => tool.name)).toEqual([
      'room_send_message'
    ])
    const call = {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'room_send_message',
        arguments: { to: 'b' },
        requestOrigin: { requestId: 'forged' }
      }
    }
    const answered = await (await post(spec, call)).json()
    expect(answered.result).toEqual({ content: [{ type: 'text', text: 'sent' }], isError: false })
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        turnId: 'turn-1',
        requestOrigin,
        tool: 'room_send_message',
        binding: { agent: 'hermes', sessionId: 's-1' }
      })
    )
    turn = null
    const outside = await (await post(spec, { ...call, id: 4 })).json()
    expect(outside.result.isError).toBe(true)
    expect(execute).toHaveBeenCalledTimes(1)
  })

  it('refuses a wrong token, other methods, and a registration whose tool set ended', async () => {
    const { tools, controller } = toolSet()
    const { spec } = await endpoint.register({
      serverName: 'studio_room',
      tools,
      binding: () => ({ agent: 'hermes', sessionId: 's-1' }),
      currentTurnId: () => 'turn-1'
    })
    expect(
      (await post(spec, { jsonrpc: '2.0', id: 1, method: 'initialize' }, 'Bearer nope')).status
    ).toBe(404)
    expect(
      (await fetch(spec.url, { headers: { Authorization: spec.headers[0]!.value } })).status
    ).toBe(405)
    controller.abort()
    expect((await post(spec, { jsonrpc: '2.0', id: 1, method: 'initialize' })).status).toBe(404)
  })
})
