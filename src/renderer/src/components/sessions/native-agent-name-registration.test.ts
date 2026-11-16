import { afterEach, describe, expect, it, vi } from 'vitest'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import { nativeNameAgent } from './native-agent-name-test-fixtures'
import { canNameNativeAgent, registerNativeAgentName } from './native-agent-name-registration'
import { upsertManagedAgentInstance } from './managed-agent-registry'
import type * as ManagedAgentRegistry from './managed-agent-registry'

const getState = vi.hoisted(() => vi.fn())
const resolveHost = vi.hoisted(() => vi.fn())
vi.mock('@/store', () => ({ useAppStore: { getState } }))
vi.mock('@/lib/resolved-worktree-execution-host', () => ({
  getResolvedExecutionHostIdForWorktree: resolveHost
}))
vi.mock('./managed-agent-registry', async (importOriginal) => ({
  ...(await importOriginal<typeof ManagedAgentRegistry>()),
  upsertManagedAgentInstance: vi.fn().mockResolvedValue([])
}))
afterEach(() => vi.clearAllMocks())

describe('explicit native Agent name registration', () => {
  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'workbuddy'] as const)(
    '%s records the name and existing native session without copying model or policy',
    async (system) => {
      getState.mockReturnValue({ allWorktrees: () => [] })
      const original = nativeNameAgent(`${system}:agent:original`, system)
      const before = structuredClone(original)
      await registerNativeAgentName(original, 'Review lead')
      expect(upsertManagedAgentInstance).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          system,
          displayName: 'Review lead',
          nativeGroupKey: original.id,
          workspaceId: FLOATING_TERMINAL_WORKTREE_ID,
          workspacePath: '/original',
          providerSession: { key: 'session_id', id: 'original-session' }
        })
      )
      const saved = vi.mocked(upsertManagedAgentInstance).mock.calls[0][0]
      expect(saved).not.toHaveProperty('launchModel')
      expect(saved).not.toHaveProperty('codexSandboxMode')
      expect(original).toEqual(before)
    }
  )

  it('maps a remote name only to its actual owner workspace', async () => {
    const agent = nativeNameAgent('ssh:peer:hermes:profile:main', 'hermes')
    agent.historyEntry = { ...agent.sessions[0], executionHostId: 'ssh:peer' }
    getState.mockReturnValue({
      allWorktrees: () => [
        { id: 'local', path: '/original' },
        { id: 'remote', path: '/original' }
      ]
    })
    resolveHost.mockImplementation((_state, id: string) => (id === 'remote' ? 'ssh:peer' : 'local'))
    await registerNativeAgentName(agent, 'Remote lead')
    expect(upsertManagedAgentInstance).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: 'remote', nativeGroupKey: agent.id })
    )
  })

  it('does not adopt a foreign runtime through a floating local workspace', async () => {
    const agent = nativeNameAgent('ssh:peer:hermes:profile:main', 'hermes')
    agent.historyEntry = { ...agent.sessions[0], executionHostId: 'ssh:peer' }
    getState.mockReturnValue({ allWorktrees: () => [] })
    await expect(registerNativeAgentName(agent, 'Remote lead')).rejects.toThrow(
      'native_agent_execution_workspace_unavailable'
    )
    expect(upsertManagedAgentInstance).not.toHaveBeenCalled()
  })

  it('hides adoption for a process without an original conversation identity', () => {
    const agent = nativeNameAgent('workbuddy:process:123', 'workbuddy')
    agent.historyEntry = { ...agent.sessions[0], sessionId: 'process:123' }
    expect(canNameNativeAgent(agent)).toBe(false)
  })
})
