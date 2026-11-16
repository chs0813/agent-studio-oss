import { expect, it, vi } from 'vitest'
import { projectAgentInstances } from './agent-instance-projection'
import { projectSessions, type RuntimeSourceEntry } from './session-projection'
import { closeDuplicateAgentTabs } from './agent-session-directory-helpers'

const state = vi.hoisted(() => ({
  closeTab: vi.fn(),
  repos: [{ id: 'repo', connectionId: null, executionHostId: 'local' }],
  worktreesByRepo: {
    repo: [
      { id: 'repo::local', repoId: 'repo', hostId: 'local' },
      { id: 'repo::remote', repoId: 'repo', hostId: 'ssh:peer' }
    ]
  },
  tabsByWorktree: {
    'repo::local': [{ id: 'local-tab', initialProviderSession: { id: 'shared-native-id' } }],
    'repo::remote': [
      { id: 'remote-tab', initialProviderSession: { id: 'shared-native-id' } },
      { id: 'remote-duplicate', initialProviderSession: { id: 'shared-native-id' } }
    ]
  }
}))
vi.mock('@/store', () => ({ useAppStore: { getState: () => state } }))

it('does not close another host tab as a duplicate of the selected original Agent', () => {
  const runtime: RuntimeSourceEntry = {
    sessionId: 'shared-native-id',
    runId: null,
    title: 'Agent',
    cwd: '/work',
    branch: null,
    model: null,
    createdAt: '',
    modifiedAt: '',
    messageCount: 1,
    totalTokens: 0,
    status: null,
    system: 'claude',
    agentId: 'claude',
    transport: 'direct'
  }
  const entry = projectSessions([], new Map(), [runtime])[0]
  const remote = projectAgentInstances([{ ...entry, executionHostId: 'ssh:peer' }])[0]
  closeDuplicateAgentTabs(remote, 'remote-tab')
  expect(state.closeTab).toHaveBeenCalledExactlyOnceWith('remote-duplicate', {
    recordInteraction: false,
    reason: 'cleanup'
  })
})
