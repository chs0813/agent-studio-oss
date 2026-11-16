import { expect, it, vi } from 'vitest'
import { createEaselStudioDoctorReader } from './easel-studio-doctor-runtime'
import { MANAGED_AGENT_HOOK_TARGETS } from '../../shared/managed-agent-hook-targets'

function fixture() {
  const verify = vi.fn().mockResolvedValue(['test-engine'])
  const deps = {
    getSettings: vi.fn().mockReturnValue({
      n8nNativeHost: {
        enabled: false,
        port: 0,
        connectionId: '00000000-0000-4000-8000-000000000001'
      }
    }),
    graphReady: () => true,
    hookListener: () => true,
    hookStatuses: vi.fn().mockReturnValue([
      { agentType: 'codex', state: 'waiting', worktreeId: 'local-worktree', connectionId: null },
      { agentType: 'codex', state: 'working', worktreeId: 'other-worktree', connectionId: null },
      {
        agentType: 'codex',
        state: 'blocked',
        worktreeId: 'local-worktree',
        connectionId: 'remote-host'
      }
    ]),
    worktreeIds: vi.fn().mockResolvedValue(['local-worktree']),
    existingQueue: vi.fn().mockReturnValue(undefined),
    existingN8n: vi.fn().mockReturnValue({
      host: { status: () => ({ running: false }) },
      connection: {
        status: () => ({ settings: {}, hasCredential: true }),
        verifiedNativeEngineIdentities: verify
      }
    }),
    detectCli: vi.fn().mockResolvedValue({ codex: { state: 'found' } })
  }
  return { deps, verify, read: createEaselStudioDoctorReader(deps) }
}
const context = { path: '/workspace', executionHostId: 'local' as const }

it('reads the callback configuration from its actual settings field', async () => {
  const f = fixture()
  f.deps.getSettings.mockReturnValue({
    n8nNativeHost: { enabled: true, port: 0, connectionId: '00000000-0000-4000-8000-000000000001' }
  })
  expect((await f.read(context, [])).nativeHost).toEqual({ enabled: true, listening: false })
})

it('uses selected CLI targets only and reads workspace-local hook states without active requests', async () => {
  const f = fixture()
  const value = await f.read(context, ['codex'])
  expect(
    f.deps.detectCli.mock.calls[0][0].map((target: { agent: string }) => target.agent)
  ).toEqual(['codex'])
  expect(f.deps.detectCli).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
    shouldHydrateShellPath: false
  })
  expect(value.agentStates).toEqual({ codex: ['waiting'] })
  expect(value.queue).toBeNull()
  expect(f.verify).not.toHaveBeenCalled()
})
it('does not detect CLIs or read Agent state when systems are unused', async () => {
  const f = fixture()
  await f.read(context, [])
  expect(f.deps.detectCli).not.toHaveBeenCalled()
  expect(f.deps.hookStatuses).not.toHaveBeenCalled()
  expect(f.verify).not.toHaveBeenCalled()
})
it('uses the current configured connection owner and keeps transport loss unverifiable', async () => {
  const f = fixture()
  f.deps.getSettings.mockReturnValue({ n8nEngine: { engineNamespace: 'test-engine' } })
  expect((await f.read(context, [])).engine.connected).toBe(true)
  f.verify.mockRejectedValue(new Error('connection_lost'))
  expect((await f.read(context, [])).engine.connected).toBeNull()
  f.verify.mockRejectedValue(new Error('n8n_execution_engine_mismatch'))
  expect((await f.read(context, [])).engine.connected).toBe(false)
})
it('does not probe a remote host locally and retains a failed scope read', async () => {
  const f = fixture()
  await expect(f.read({ ...context, executionHostId: 'ssh:test' }, ['codex'])).rejects.toThrow(
    'execution_host'
  )
  expect(f.deps.detectCli).not.toHaveBeenCalled()
  f.deps.worktreeIds.mockRejectedValue(new Error('workspace_unavailable'))
  expect((await f.read(context, ['codex'])).agentStateScopeVerified).toBe(false)
})

it.each([
  { system: 'openclaw', state: 'found' },
  { system: 'openclaw', state: 'missing' },
  { system: 'opencode', state: 'found' },
  { system: 'opencode', state: 'missing' }
] as const)(
  'reports $state for the selected $system CLI without changing hook installation targets',
  async ({ system, state }) => {
    const f = fixture()
    f.deps.detectCli.mockResolvedValue({ [system]: { state } })
    const value = await f.read(context, [system])
    expect(f.deps.detectCli).toHaveBeenCalledWith(
      [
        expect.objectContaining({ agent: system, tuiAgent: system, executableCandidates: [system] })
      ],
      expect.anything(),
      { shouldHydrateShellPath: false }
    )
    expect(value.cliPresence[system]).toBe(state)
    expect(MANAGED_AGENT_HOOK_TARGETS.map((target) => target.agent)).not.toContain(system)
    expect(f.verify).not.toHaveBeenCalled()
  }
)
