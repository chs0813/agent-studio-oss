import { describe, expect, it, vi } from 'vitest'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import { CodexAppServerAdapter } from './codex-app-server'
import { NativeSessionDynamicTools } from './native-session-dynamic-tools'
import { respondToCodexServerRequest } from './codex-server-request'
import { GrokAcpSessionAdapter } from './grok-acp'
import { GrokAcpMcpServer } from './grok-acp-mcp'
import { respondToGrokAcpServerRequest } from './grok-acp-server-request'

function toolSet(signal?: AbortSignal): NativeSessionToolSet {
  return {
    definitions: [{ name: 'room_test', description: 'Test', inputSchema: { type: 'object' } }],
    execute: vi.fn(async () => ({ success: true, text: 'ok' })),
    ...(signal ? { signal } : {})
  }
}

describe('native host policy facts and actual consumers', () => {
  it('reports configured overrides without starting providers or claiming native defaults', () => {
    const spawnProcess = vi.fn(() => {
      throw new Error('must_not_spawn')
    })
    for (const adapter of [
      new CodexAppServerAdapter({ spawnProcess }),
      new GrokAcpSessionAdapter({ spawnProcess })
    ]) {
      expect(adapter.hostPolicy.sandboxOverride).toBeNull()
    }
    expect(
      new CodexAppServerAdapter({ sandboxMode: 'read-only', spawnProcess }).hostPolicy
        .sandboxOverride
    ).toBe('read-only')
    expect(
      new GrokAcpSessionAdapter({ sandboxProfile: 'read-only', spawnProcess }).hostPolicy
        .sandboxOverride
    ).toBe('read-only')
    expect(spawnProcess).not.toHaveBeenCalled()
  })

  it.each([
    'item/commandExecution/requestApproval',
    'item/fileChange/requestApproval',
    'item/toolCall/requestApproval'
  ])('Codex %s uses the same decline decision reported in host facts', async (method) => {
    const response = vi.fn()
    const registry = new NativeSessionDynamicTools()
    const adapter = new CodexAppServerAdapter()
    await respondToCodexServerRequest({ id: 'approval-a', method }, registry, response)
    expect(response).toHaveBeenCalledExactlyOnceWith({
      jsonrpc: '2.0',
      id: 'approval-a',
      result: { decision: adapter.hostPolicy.generalApproval }
    })
    expect(adapter.hostPolicy.generalApproval).toBe('decline')
  })

  it('Codex tool execution is thread-scoped and stops after registration revocation', async () => {
    const signal = new AbortController()
    const tools = toolSet(signal.signal)
    const registry = new NativeSessionDynamicTools()
    const binding = { agent: 'codex', sessionId: 'thread-a' } as const
    registry.register(binding, tools)
    registry.begin(binding)
    registry.acknowledge(binding.sessionId, 'turn-a')
    const request = {
      threadId: 'thread-a',
      turnId: 'turn-a',
      callId: 'call-a',
      tool: 'room_test',
      arguments: {}
    }
    expect(new CodexAppServerAdapter().hostPolicy.toolBridge).toBe('thread-scoped')
    expect(await registry.call(request)).toMatchObject({ success: true })
    for (const change of [
      { threadId: 'thread-b' },
      { turnId: 'turn-b' },
      { tool: 'not_registered' },
      { namespace: 'foreign' }
    ]) {
      expect(await registry.call({ ...request, ...change, callId: 'rejected' })).toMatchObject({
        success: false
      })
    }
    signal.abort()
    expect(await registry.call({ ...request, callId: 'after-revoke' })).toMatchObject({
      success: false
    })
    expect(tools.execute).toHaveBeenCalledTimes(1)
    registry.clear()
  })

  function grokFixture() {
    const signal = new AbortController()
    const tools = toolSet(signal.signal)
    const mcp = new GrokAcpMcpServer({ agent: 'grok', sessionId: 'session-a' }, tools)
    mcp.begin('turn-a')
    const server = mcp.permissionPattern().slice('MCPTool('.length, -'__*)'.length)
    const params = {
      sessionId: 'session-a',
      toolCall: {
        rawInput: { variant: 'UseTool', tool_name: `${server}__room_test`, tool_input: {} }
      },
      options: [
        { optionId: 'once', kind: 'allow_once' },
        { optionId: 'always', kind: 'allow_always' }
      ]
    }
    return { mcp, signal, tools, params }
  }

  it('Grok permits only the active registered group namespace and selects allow-once', async () => {
    const { mcp, tools, params } = grokFixture()
    const response = vi.fn()
    await respondToGrokAcpServerRequest(
      { id: 'p', method: 'session/request_permission', params },
      mcp,
      response
    )
    expect(response).toHaveBeenCalledExactlyOnceWith({
      jsonrpc: '2.0',
      id: 'p',
      result: { outcome: { outcome: 'selected', optionId: 'once' } }
    })
    expect(new GrokAcpSessionAdapter().hostPolicy.toolBridge).toBe('room-namespace')
    expect(tools.execute).not.toHaveBeenCalled()
    mcp.end()
  })

  it.each([
    'general-command',
    'other-session',
    'foreign-namespace',
    'unknown-tool',
    'allow-always-only',
    'revoked',
    'inactive'
  ])('Grok refuses %s through the actual permission request consumer', async (caseName) => {
    const { mcp, signal, tools, params } = grokFixture()
    if (caseName === 'general-command') {
      params.toolCall.rawInput.variant = 'RunCommand'
    }
    if (caseName === 'other-session') {
      params.sessionId = 'session-b'
    }
    if (caseName === 'foreign-namespace') {
      params.toolCall.rawInput.tool_name = 'foreign__room_test'
    }
    if (caseName === 'unknown-tool') {
      params.toolCall.rawInput.tool_name = params.toolCall.rawInput.tool_name.replace(
        'room_test',
        'not_registered'
      )
    }
    if (caseName === 'allow-always-only') {
      params.options = params.options.filter((option) => option.kind === 'allow_always')
    }
    if (caseName === 'revoked') {
      signal.abort()
    }
    if (caseName === 'inactive') {
      mcp.end()
    }
    const response = vi.fn()
    await respondToGrokAcpServerRequest(
      { id: 'p', method: 'session/request_permission', params },
      mcp,
      response
    )
    expect(response).toHaveBeenCalledExactlyOnceWith({
      jsonrpc: '2.0',
      id: 'p',
      result: { outcome: { outcome: new GrokAcpSessionAdapter().hostPolicy.generalApproval } }
    })
    expect(tools.execute).not.toHaveBeenCalled()
    mcp.end()
  })
})
