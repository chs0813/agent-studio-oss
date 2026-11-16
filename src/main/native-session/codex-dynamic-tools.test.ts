import { describe, expect, it, vi } from 'vitest'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import { CodexAppServerAdapter } from './codex-app-server'
import { CodexToolProtocolPeer } from './codex-tool-protocol.fixture'

const binding = {
  agent: 'codex',
  managedAgentId: 'a',
  sessionId: 'saved-room-thread',
  cwd: '/tmp/room-test'
} as const
function fixture(defaultTools?: NativeSessionToolSet) {
  const peer = new CodexToolProtocolPeer()
  const execute = vi.fn<NativeSessionToolSet['execute']>(async () => ({
    success: true,
    text: 'ok'
  }))
  const tools: NativeSessionToolSet = {
    definitions: [
      { name: 'room_test', description: 'Test', inputSchema: { type: 'object', properties: {} } }
    ],
    execute
  }
  const adapter = new CodexAppServerAdapter({
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The existing byte-level peer supplies the pipes and lifecycle used by this connection; no OS process is spawned.
    spawnProcess: () => peer as never,
    resolveTools: () => defaultTools
  })
  return { peer, execute, tools, adapter }
}

describe('Codex dynamic tool wire contract', () => {
  it('refreshes unchanged definitions between turns while retaining the native thread', async () => {
    const f = fixture()
    const next: NativeSessionToolSet = {
      ...f.tools,
      execute: async () => ({ success: true, text: 'next-policy' })
    }
    let current = f.tools
    f.tools.forNextTurn = () => current
    try {
      await f.adapter.resume(binding, f.tools)
      await f.adapter.send(binding, 'first')
      f.peer.complete(binding.sessionId)
      await new Promise((resolve) => setImmediate(resolve))
      current = next
      await f.adapter.send(binding, 'second')
      expect(await f.peer.call(binding.sessionId, 'room_test', {})).toMatchObject({
        success: true,
        contentItems: [{ type: 'inputText', text: 'next-policy' }]
      })
      expect(f.peer.writes.filter((entry) => entry.method === 'turn/start')).toHaveLength(2)
    } finally {
      await f.adapter.close()
    }
  })

  it('requires a fresh native thread before a changed tool list crosses the send gate', async () => {
    const f = fixture()
    const next: NativeSessionToolSet = {
      definitions: [{ name: 'new_room_tool', description: 'New', inputSchema: { type: 'object' } }],
      execute: async () => ({ success: true, text: 'new' })
    }
    let current = f.tools
    f.tools.forNextTurn = () => current
    const beforeSend = vi.fn()
    try {
      await f.adapter.resume(binding, f.tools)
      current = next
      await expect(f.adapter.send(binding, 'not started', { beforeSend })).rejects.toThrow(
        'native_tool_reconnect_required'
      )
      expect(beforeSend).not.toHaveBeenCalled()
      expect(f.peer.writes.some((entry) => entry.method === 'turn/start')).toBe(false)
      const created = await f.adapter.createSession({ ...binding, sessionId: '' }, next)
      await f.adapter.send({ ...binding, sessionId: created.runtimeSessionId }, 'new session')
      expect(await f.peer.call(created.runtimeSessionId, 'new_room_tool', {})).toMatchObject({
        success: true
      })
    } finally {
      await f.adapter.close()
    }
  })
  it('advertises default host tools for a new managed thread and preserves that registration', async () => {
    const execute = vi.fn(async () => ({ success: true, text: 'converted' }))
    const defaults: NativeSessionToolSet = {
      definitions: [
        { name: 'easel_documents_convert', description: 'Convert', inputSchema: { type: 'object' } }
      ],
      execute
    }
    const f = fixture(defaults)
    try {
      const created = await f.adapter.createSession({ ...binding, sessionId: '' })
      expect(
        f.peer.writes.find((frame) => frame.method === 'thread/start')?.params?.dynamicTools
      ).toEqual(defaults.definitions.map((tool) => ({ type: 'function', ...tool })))
      // History readers carry only the provider thread; keep the original registration's owner.
      await f.adapter.resume({ agent: 'codex', sessionId: created.runtimeSessionId })
      await f.adapter.send({ ...binding, sessionId: created.runtimeSessionId }, 'convert')
      expect(await f.peer.call(created.runtimeSessionId, 'easel_documents_convert', {})).toEqual({
        success: true,
        contentItems: [{ type: 'inputText', text: 'converted' }]
      })
      expect(execute).toHaveBeenCalledTimes(1)
    } finally {
      await f.adapter.close()
    }
  })

  it('keeps an explicit Room toolset when a default host tool resolver also exists', async () => {
    const f = fixture({
      definitions: [
        { name: 'easel_documents_convert', description: 'Convert', inputSchema: { type: 'object' } }
      ],
      execute: vi.fn()
    })
    try {
      const created = await f.adapter.createSession({ ...binding, sessionId: '' }, f.tools)
      const current = { ...binding, sessionId: created.runtimeSessionId }
      await f.adapter.send(current, 'room message')
      expect(await f.peer.call(current.sessionId, 'room_test', {})).toEqual({
        success: true,
        contentItems: [{ type: 'inputText', text: 'ok' }]
      })
      expect(f.execute).toHaveBeenCalledTimes(1)
    } finally {
      await f.adapter.close()
    }
  })

  it('accepts early requests only after the locally sent turn is acknowledged, using the saved binding', async () => {
    const f = fixture()
    try {
      await f.adapter.resume(binding, f.tools)
      f.peer.onRequest = (frame) => {
        if (frame.method !== 'turn/start') {
          return false
        }
        f.peer.emitFrame({
          id: 'early-request',
          method: 'item/tool/call',
          params: {
            threadId: binding.sessionId,
            turnId: 'early-turn',
            callId: 'early-call',
            namespace: null,
            tool: 'room_test',
            arguments: { managedAgentId: 'forged' }
          }
        })
        expect(f.execute).not.toHaveBeenCalled()
        queueMicrotask(() =>
          f.peer.emitFrame({ id: frame.id, result: { turn: { id: 'early-turn' } } })
        )
        return true
      }
      await f.adapter.send(binding, 'message')
      await vi.waitFor(() => expect(f.execute).toHaveBeenCalledTimes(1))
      expect(f.execute.mock.calls[0][0]).toMatchObject({
        binding,
        turnId: 'early-turn',
        callId: 'early-call',
        arguments: { managedAgentId: 'forged' }
      })
      await vi.waitFor(() =>
        expect(f.peer.writes.find((frame) => frame.id === 'early-request')?.result).toEqual({
          success: true,
          contentItems: [{ type: 'inputText', text: 'ok' }]
        })
      )
    } finally {
      await f.adapter.close()
    }
  })

  it('uses tool results for tool failures while keeping approvals declined', async () => {
    const f = fixture()
    try {
      await f.adapter.resume(binding, f.tools)
      await f.adapter.send(binding, 'message')
      f.execute.mockRejectedValueOnce(new Error('SECRET/provider/path'))
      expect(await f.peer.call(binding.sessionId, 'room_test', {})).toEqual({
        success: false,
        contentItems: [{ type: 'inputText', text: 'native_tool_execution_failed' }]
      })
      f.peer.emitFrame({
        id: 'approval',
        method: 'item/toolCall/requestApproval',
        params: { threadId: binding.sessionId }
      })
      expect(f.peer.writes.find((frame) => frame.id === 'approval')?.result).toEqual({
        decision: 'decline'
      })
    } finally {
      await f.adapter.close()
    }
  })

  it('rejects callbacks for private or idle threads and conflicting registrations', async () => {
    const f = fixture()
    try {
      await f.adapter.resume(binding)
      await f.adapter.send(binding, 'private chat')
      expect((await f.peer.call(binding.sessionId, 'room_test', {})).success).toBe(false)
      f.peer.complete(binding.sessionId)
      await f.adapter.resume(binding, f.tools)
      expect((await f.peer.call(binding.sessionId, 'room_test', {})).success).toBe(false)
      await expect(f.adapter.resume({ ...binding, managedAgentId: 'b' }, f.tools)).rejects.toThrow(
        'binding_conflict'
      )
      expect(f.execute).not.toHaveBeenCalled()
    } finally {
      await f.adapter.close()
    }
  })

  it('does not let an old completion revoke a newer turn, but abort revokes immediately', async () => {
    const f = fixture()
    try {
      await f.adapter.resume(binding, f.tools)
      const old = await f.adapter.send(binding, 'first')
      f.peer.complete(binding.sessionId)
      await f.adapter.send(binding, 'second')
      f.peer.emitFrame({
        method: 'turn/completed',
        params: { threadId: binding.sessionId, turn: { id: old.turnId, status: 'completed' } }
      })
      expect((await f.peer.call(binding.sessionId, 'room_test', {})).success).toBe(true)
      await f.adapter.abort(binding)
      expect((await f.peer.call(binding.sessionId, 'room_test', {})).success).toBe(false)
    } finally {
      await f.adapter.close()
    }
  })

  it('invalidates outstanding tool capabilities on a process error and reacquires the thread after reconnect', async () => {
    const f = fixture()
    try {
      await f.adapter.resume(binding, f.tools)
      await f.adapter.send(binding, 'first')
      await f.peer.call(binding.sessionId, 'room_test', {})
      const caller = f.execute.mock.calls[0][0]
      expect(caller.isCurrent()).toBe(true)
      f.peer.emit('error', new Error('pipe failure'))
      expect(caller.isCurrent()).toBe(false)
      await expect(f.adapter.resume(binding, f.tools)).rejects.toThrow(/closed/)
      f.peer.emit('exit', 0)
      await f.adapter.resume(binding, f.tools)
      expect(f.peer.writes.filter((frame) => frame.method === 'thread/resume')).toHaveLength(2)
    } finally {
      await f.adapter.close()
    }
  })

  it('revokes pending tools on owner close and permits a new owner on the same native adapter', async () => {
    const f = fixture()
    const owner = new AbortController()
    try {
      await f.adapter.resume(binding, { ...f.tools, signal: owner.signal })
      f.peer.onRequest = (frame) => frame.method === 'turn/start'
      const sending = f.adapter.send(binding, 'waiting').catch(() => null)
      await vi.waitFor(() =>
        expect(f.peer.writes.some((frame) => frame.method === 'turn/start')).toBe(true)
      )
      const pending = f.peer.call(binding.sessionId, 'room_test', {}, { turnId: 'unacknowledged' })
      owner.abort()
      expect((await pending).success).toBe(false)
      expect(f.execute).not.toHaveBeenCalled()
      await f.adapter.resume(binding, f.tools)
      await f.adapter.close()
      await sending
    } finally {
      await f.adapter.close()
    }
  })

  it('ignores stale process frames and exits after a new connection is established', async () => {
    const old = new CodexToolProtocolPeer()
    const next = new CodexToolProtocolPeer()
    let spawns = 0
    const adapter = new CodexAppServerAdapter({
      spawnProcess: () => (++spawns === 1 ? old : next) as never
    })
    const f = fixture()
    try {
      await adapter.resume(binding, f.tools)
      await adapter.send(binding, 'first')
      old.emit('error', new Error('pipe failure'))
      await expect(adapter.resume(binding, f.tools)).rejects.toThrow(/closed/)
      old.emit('exit', 0)
      await adapter.resume(binding, f.tools)
      await adapter.send(binding, 'second')
      old.complete(binding.sessionId)
      old.emit('exit')
      expect((await next.call(binding.sessionId, 'room_test', {})).success).toBe(true)
      expect(f.execute).toHaveBeenCalledTimes(1)
    } finally {
      await adapter.close()
    }
  })

  it('bounds per-turn calls and argument bytes without dispatching excess work', async () => {
    const f = fixture()
    try {
      await f.adapter.resume(binding, f.tools)
      await f.adapter.send(binding, 'first')
      const tooLarge = await f.peer.call(binding.sessionId, 'room_test', {
        text: 'x'.repeat(20_001)
      })
      expect(tooLarge.success).toBe(false)
      await Promise.all(
        Array.from({ length: 100 }, (_, n) => f.peer.call(binding.sessionId, 'room_test', { n }))
      )
      expect((await f.peer.call(binding.sessionId, 'room_test', {})).success).toBe(false)
      expect(f.execute).toHaveBeenCalledTimes(100)
    } finally {
      await f.adapter.close()
    }
  })
})
