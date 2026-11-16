import { describe, expect, it, vi } from 'vitest'
import { AcpJsonRpcConnection } from './acp-json-rpc-connection'

function connection(timeoutMs = 1_000) {
  const write = vi.fn<(chunk: string) => void>()
  const onServerRequest = vi.fn()
  const onNotification = vi.fn()
  const rpc = new AcpJsonRpcConnection({
    provider: 'WorkBuddy',
    timeoutMs,
    write,
    onServerRequest,
    onNotification
  })
  return { rpc, write, onServerRequest, onNotification }
}

describe('shared native ACP connection', () => {
  it('matches out-of-order replies and fragmented newline frames', async () => {
    const { rpc, write } = connection()
    const first = rpc.request('initialize', { protocolVersion: 1 })
    const second = rpc.request('session/load', { sessionId: 'original-session' })
    expect(write.mock.calls[1]?.[0]).toBe(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: 'agent-studio-workbuddy-2',
        method: 'session/load',
        params: { sessionId: 'original-session' }
      })}\n`
    )
    rpc.receive('{"id":"agent-studio-workbuddy-2","result":{"loaded":true}}\n{"id":')
    await expect(second).resolves.toEqual({ loaded: true })
    rpc.receive('"agent-studio-workbuddy-1","result":{"protocolVersion":1}}\n')
    await expect(first).resolves.toEqual({ protocolVersion: 1 })
  })

  it('routes native server requests and notifications separately from responses', () => {
    const { rpc, onServerRequest, onNotification } = connection()
    rpc.receive(
      '{"id":17,"method":"session/request_permission","params":{"sessionId":"original"}}\n' +
        '{"method":"session/update","params":{"update":{"sessionUpdate":"agent_message_chunk"}}}\n'
    )
    expect(onServerRequest).toHaveBeenCalledWith({
      id: 17,
      method: 'session/request_permission',
      params: { sessionId: 'original' }
    })
    expect(onNotification).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'session/update' })
    )
  })

  it('ignores malformed frames and unrelated responses without losing the next reply', async () => {
    const { rpc, onNotification, onServerRequest } = connection()
    const pending = rpc.request('session/load', {})
    rpc.receive(
      'native diagnostic\nnull\n{"id":false}\n{"id":"unknown","result":{}}\n' +
        '{"id":"agent-studio-workbuddy-1","result":{"loaded":true}}\n'
    )
    await expect(pending).resolves.toEqual({ loaded: true })
    expect(onNotification).not.toHaveBeenCalled()
    expect(onServerRequest).not.toHaveBeenCalled()
  })

  it('preserves provider errors and their concrete details', async () => {
    const { rpc } = connection()
    const pending = rpc.request('session/load', {})
    rpc.receive(
      '{"id":"agent-studio-workbuddy-1","error":{"code":-32602,"message":"Invalid params","data":{"details":"missing session"}}}\n'
    )
    await expect(pending).rejects.toThrow('Invalid params: missing session')
  })

  it('clears timed-out requests so late replies do not become server requests', async () => {
    vi.useFakeTimers()
    try {
      const { rpc, onServerRequest } = connection(10)
      const rejected = expect(rpc.request('session/load', {})).rejects.toThrow(
        'WorkBuddy ACP request timed out: session/load'
      )
      await vi.advanceTimersByTimeAsync(10)
      await rejected
      rpc.receive('{"id":"agent-studio-workbuddy-1","result":{}}\n')
      expect(onServerRequest).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('retains a prompt past 30 minutes and consumes its eventual response', async () => {
    vi.useFakeTimers()
    const { rpc } = connection(1_800_000)
    const completed = vi.fn()
    const failed = vi.fn()
    const result = rpc.request('session/prompt', {}).then(completed, failed)
    try {
      await vi.advanceTimersByTimeAsync(31 * 60_000)
      expect(failed).not.toHaveBeenCalled()
      expect(completed).not.toHaveBeenCalled()
      rpc.receive('{"id":"agent-studio-workbuddy-1","result":{"stopReason":"end_turn"}}\n')
      await result
      expect(completed).toHaveBeenCalledWith({ stopReason: 'end_turn' })
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      rpc.rejectPending(new Error('closed'))
      await result
      vi.useRealTimers()
    }
  })

  it('rejects all pending requests on original process exit and clears timers', async () => {
    vi.useFakeTimers()
    try {
      const { rpc } = connection()
      const first = expect(rpc.request('initialize', {})).rejects.toThrow('native exited')
      const second = expect(rpc.request('session/prompt', {})).rejects.toThrow('native exited')
      rpc.rejectPending(new Error('native exited'))
      await Promise.all([first, second])
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('rejects synchronous transport failures without leaking a timer', async () => {
    vi.useFakeTimers()
    try {
      const { rpc, write } = connection()
      write.mockImplementation(() => {
        throw new Error('original stdin closed')
      })
      await expect(rpc.request('session/load', {})).rejects.toThrow('original stdin closed')
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})
