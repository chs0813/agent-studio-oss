import type * as ProcessModule from '../../shared/child-process/run-process'
import type { NativeSessionSpawn } from './native-session-process'
import { ChildProcess, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { studioClaudeCompactWindow } from './claude-auto-compact-window'
import { prepareClaudeNativeTurn } from './native-cli-session-launch'
import { NativeCliSessionAdapter } from './native-cli-session'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
const mocks = vi.hoisted(() => ({ run: vi.fn() }))
vi.mock('../../shared/child-process/run-process', async (original) => ({
  ...(await original<typeof ProcessModule>()),
  runProcess: mocks.run
}))
vi.mock('../rate-limits/claude-oauth-credentials', () => ({
  readClaudeOAuthCredentials: vi.fn(async () => ({
    token: null,
    source: 'none',
    hasRefreshableCredentials: false
  }))
}))
const instances = [
  { id: 'a', system: 'claude', providerSession: { key: 'session_id', id: 'private' } }
]
const resolveCompactWindow = (binding: NativeSessionBinding) =>
  studioClaudeCompactWindow(binding, instances)
beforeEach(() => {
  vi.stubEnv('CLAUDE_CONFIG_DIR', '/nonexistent-r22-compact-settings')
  vi.stubEnv('CLAUDE_CODE_AUTO_COMPACT_WINDOW', '')
  mocks.run.mockResolvedValue({ code: 0, stdout: '', stderr: '' })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})
it('uses the registered primary session, not the shared Agent id, as the private-session authority', () => {
  expect(resolveCompactWindow({ agent: 'claude', managedAgentId: 'a', sessionId: 'private' })).toBe(
    183000
  )
  expect(resolveCompactWindow({ agent: 'claude', managedAgentId: 'a', sessionId: 'group' })).toBe(
    160000
  )
  expect(resolveCompactWindow({ agent: 'claude', sessionId: 'unmanaged-history' })).toBe(160000)
  expect(
    resolveCompactWindow({ agent: 'codex', managedAgentId: 'a', sessionId: 'private' })
  ).toBeUndefined()
})
it.each([
  ['private', '183000'],
  ['group', '160000']
] as const)(
  'uses one scoped policy for %s in normal, fallback and /context paths',
  async (sessionId, expected) => {
    const binding: NativeSessionBinding = {
      agent: 'claude',
      managedAgentId: 'a',
      sessionId,
      cwd: '/tmp'
    }
    const normal = await prepareClaudeNativeTurn({
      binding,
      text: 'hello',
      initialTurn: false,
      hasLaunchOverride: false,
      resolveCompactWindow
    })
    expect(normal?.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW).toBe(expected)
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
      resolveCompactWindow
    })
    await adapter.send(binding, 'hello')
    expect(spawn.mock.calls[0]?.[2]?.env?.CLAUDE_CODE_AUTO_COMPACT_WINDOW).toBe(expected)
    child.emit('exit', 0, null)
    await adapter.requestContextSnapshot(binding)
    expect(mocks.run.mock.calls.at(-1)?.[0].env.CLAUDE_CODE_AUTO_COMPACT_WINDOW).toBe(expected)
    await adapter.close()
  }
)
it('keeps explicit user environment values instead of forcing the new private default', async () => {
  vi.stubEnv('CLAUDE_CODE_AUTO_COMPACT_WINDOW', '400000')
  const result = await prepareClaudeNativeTurn({
    binding: { agent: 'claude', managedAgentId: 'a', sessionId: 'private' },
    text: 'hello',
    initialTurn: false,
    hasLaunchOverride: false,
    resolveCompactWindow
  })
  expect(result?.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW).toBe('400000')
})
