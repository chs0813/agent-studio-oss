import type * as ProcessModule from '../../shared/child-process/run-process'
import { readClaudeContextCommand } from './claude-context-command'
import { ChildProcess, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { PassThrough } from 'node:stream'
import type { NativeSessionSpawn } from './native-session-process'
import { NativeCliSessionAdapter } from './native-cli-session'
import { afterEach, expect, it, vi } from 'vitest'
import { resolveClaudeAiConnectors } from '../../shared/claude-ai-connectors'
import { nativeCliEnvironment, prepareClaudeNativeTurn } from './native-cli-session-launch'
import { claudeRoomMcpArgs } from './claude-cli-room-mcp'
const mocks = vi.hoisted(() => ({ run: vi.fn(async () => ({ code: 0, stdout: '', stderr: '' })) }))
vi.mock('../../shared/child-process/run-process', async (original) => ({
  ...(await original<typeof ProcessModule>()),
  runProcess: mocks.run
}))
const binding = { agent: 'claude', managedAgentId: 'a', sessionId: 's' } as const
it('resolves explicit Agent choice before configurable default and leaves other systems alone', () => {
  expect(resolveClaudeAiConnectors(binding, [])).toBe(false)
  expect(resolveClaudeAiConnectors(binding, [], false)).toBe(false)
  expect(
    resolveClaudeAiConnectors(binding, [{ agentId: 'a', claudeAiConnectorsEnabled: true }], false)
  ).toBe(true)
  expect(
    resolveClaudeAiConnectors(binding, [{ agentId: 'a', claudeAiConnectorsEnabled: false }])
  ).toBe(false)
  for (const agent of ['codex', 'grok', 'hermes', 'openclaw', 'opencode', 'workbuddy'] as const) {
    expect(resolveClaudeAiConnectors({ ...binding, agent }, [], false)).toBeUndefined()
  }
})
it.each([true, false])(
  'uses the same environment resolver for prepared and fallback launches (%s)',
  async (enabled) => {
    const resolver = () => enabled
    const prepared = await prepareClaudeNativeTurn({
      binding,
      text: 'hello',
      initialTurn: false,
      hasLaunchOverride: false,
      resolveClaudeAiConnectors: resolver
    })
    expect(prepared?.env.ENABLE_CLAUDEAI_MCP_SERVERS).toBe(String(enabled))
    expect(
      nativeCliEnvironment('claude', binding, { resolveClaudeAiConnectors: resolver })
        .ENABLE_CLAUDEAI_MCP_SERVERS
    ).toBe(String(enabled))
    const args = claudeRoomMcpArgs(undefined, [
      { name: 'explicit', server: { transport: 'stdio', command: 'node', args: ['server.js'] } }
    ])
    const stdin = new PassThrough(),
      stdout = new PassThrough(),
      stderr = new PassThrough()
    const stdio: ChildProcessWithoutNullStreams['stdio'] = [
      stdin,
      stdout,
      stderr,
      undefined,
      undefined
    ]
    const child = Object.assign(new ChildProcess(), { stdin, stdout, stderr, stdio })
    const spawn = vi.fn<NativeSessionSpawn>(() => child)
    const adapter = new NativeCliSessionAdapter('claude', {
      spawnProcess: spawn,
      resolveClaudeAiConnectors: resolver,
      resolveMcpServers: async () => [
        { name: 'explicit', server: { transport: 'stdio', command: 'node', args: ['server.js'] } }
      ]
    })
    await adapter.send(binding, 'hello')
    expect(spawn.mock.calls[0]?.[2]?.env?.ENABLE_CLAUDEAI_MCP_SERVERS).toBe(String(enabled))
    expect(spawn.mock.calls[0]?.[1]).toEqual(expect.arrayContaining(args))
    child.emit('exit', 0, null)
    await adapter.close()
    expect(args[0]).toBe('--mcp-config')
    expect(JSON.parse(args[1] ?? '{}').mcpServers.explicit).toEqual({
      command: 'node',
      args: ['server.js']
    })
  }
)

afterEach(() => vi.unstubAllEnvs())
it('does not mutate the host environment or override unmanaged native sessions', () => {
  vi.stubEnv('ENABLE_CLAUDEAI_MCP_SERVERS', 'false')
  expect(nativeCliEnvironment('claude').ENABLE_CLAUDEAI_MCP_SERVERS).toBe('false')
  expect(
    nativeCliEnvironment('claude', binding, { resolveClaudeAiConnectors: () => true })
      .ENABLE_CLAUDEAI_MCP_SERVERS
  ).toBe('true')
  expect(process.env.ENABLE_CLAUDEAI_MCP_SERVERS).toBe('false')
})

it('also keeps the connector policy on the read-only /context subprocess', async () => {
  await readClaudeContextCommand(
    { ...binding, cwd: '/tmp' },
    { resolveClaudeAiConnectors: () => false }
  )
  expect(mocks.run).toHaveBeenCalledWith(
    expect.objectContaining({
      env: expect.objectContaining({ ENABLE_CLAUDEAI_MCP_SERVERS: 'false' }),
      args: expect.arrayContaining(['--no-session-persistence'])
    })
  )
})

it('gives verified temporary authorization priority over the user setting and default', () => {
  expect(
    resolveClaudeAiConnectors(
      binding,
      [{ agentId: 'a', claudeAiConnectorsEnabled: false }],
      false,
      true
    )
  ).toBe(true)
  expect(
    resolveClaudeAiConnectors(
      binding,
      [{ agentId: 'a', claudeAiConnectorsEnabled: true }],
      false,
      false
    )
  ).toBe(true)
  expect(resolveClaudeAiConnectors(binding, [], false, false)).toBe(false)
})
it('does not let an old runtime cleanup remove a newer original grant reader', async () => {
  const { bindStudioClaudeAiConnectorGrantResolver, hasStudioClaudeAiConnectorGrant } =
    await import('./studio-session-tool-binding')
  const closeOld = bindStudioClaudeAiConnectorGrantResolver(() => false)
  const closeCurrent = bindStudioClaudeAiConnectorGrantResolver(() => true)
  closeOld()
  expect(hasStudioClaudeAiConnectorGrant('a')).toBe(true)
  closeCurrent()
  expect(hasStudioClaudeAiConnectorGrant('a')).toBe(false)
})
