import { expect, it } from 'vitest'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import { NativeSessionDynamicTools } from './native-session-dynamic-tools'

function tools(): NativeSessionToolSet {
  return {
    definitions: [{ name: 'tool', description: 'tool', inputSchema: {} }],
    execute: async (request) => ({ success: true, text: request.binding.cwd ?? '' })
  }
}
const params = { threadId: 'session', tool: 'tool', arguments: {} }

it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'] as const)(
  'keeps the host request origin on the %s turn without changing tool registration',
  async (agent) => {
    const registry = new NativeSessionDynamicTools()
    const set = tools()
    set.execute = async (request) => ({
      success: true,
      text: JSON.stringify(request.requestOrigin) ?? 'missing'
    })
    const binding: NativeSessionBinding = { agent, sessionId: 'session', managedAgentId: 'a' }
    const origin = {
      owner: 'native_chat_queue' as const,
      requestId: 'original',
      attemptId: 'attempt-1'
    }
    registry.register(binding, set)
    registry.begin(binding, origin)
    origin.requestId = 'mutated-after-admission'
    registry.acknowledge('session', 'first')
    expect(
      await registry.call({
        ...params,
        turnId: 'first',
        callId: 'one',
        requestOrigin: { owner: 'native_chat_queue', requestId: 'forged', attemptId: 'forged' }
      })
    ).toMatchObject({
      text: JSON.stringify({
        owner: 'native_chat_queue',
        requestId: 'original',
        attemptId: 'attempt-1'
      })
    })
    registry.end('session', 'first')
    registry.begin(binding, {
      owner: 'native_chat_queue',
      requestId: 'original',
      attemptId: 'attempt-2'
    })
    registry.acknowledge('session', 'second')
    expect(await registry.call({ ...params, turnId: 'second', callId: 'two' })).toMatchObject({
      text: JSON.stringify({
        owner: 'native_chat_queue',
        requestId: 'original',
        attemptId: 'attempt-2'
      })
    })
    expect(registry.registeredTools('session')).toBe(set)
    registry.clear()
  }
)

it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'] as const)(
  'pins the actual %s binding for each admitted turn without changing a legacy tool set',
  async (agent) => {
    const registry = new NativeSessionDynamicTools()
    const set = tools()
    const first: NativeSessionBinding = {
      agent,
      sessionId: 'session',
      managedAgentId: 'a',
      cwd: '/cwd-a'
    }
    registry.register(first, set)
    registry.begin(first)
    registry.acknowledge('session', 'first')
    expect(await registry.call({ ...params, turnId: 'first', callId: 'one' })).toMatchObject({
      text: '/cwd-a'
    })
    registry.end('session', 'first')
    const second = { ...first, cwd: '/cwd-b' }
    registry.register(second, set)
    registry.begin(second)
    registry.acknowledge('session', 'second')
    expect(await registry.call({ ...params, turnId: 'second', callId: 'two' })).toMatchObject({
      text: '/cwd-b'
    })
    registry.clear()
  }
)

it('changes tool authority only to the original owner’s next snapshot after the active turn ends', () => {
  const registry = new NativeSessionDynamicTools()
  const first = tools()
  const next = tools()
  first.forNextTurn = () => next
  const binding: NativeSessionBinding = {
    agent: 'codex',
    sessionId: 'session',
    managedAgentId: 'a'
  }
  registry.register(binding, first)
  registry.begin(binding)
  expect(() => registry.register(binding, next)).toThrow('native_tool_turn_busy')
  expect(registry.registeredTools('session')).toBe(first)
  registry.end('session')
  registry.register(binding, next)
  expect(registry.registeredTools('session')).toBe(next)
  expect(() => registry.register(binding, tools())).toThrow('native_tool_binding_conflict')
  registry.clear()
})
