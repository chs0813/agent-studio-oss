import { afterEach, describe, expect, it } from 'vitest'
import type { NativeChatQueueScope } from '../../shared/native-chat-message-queue'
import { NativeChatMessageQueueStore } from './native-chat-message-queue-store'
import { findNativeChatFolderHolder } from './native-chat-folder-lock'
import { recordFolderWrite } from './native-chat-folder-writes.test-support'
import {
  configureNativeChatFolderPeers,
  projectFolderPeers
} from './native-chat-folder-coordinators'

const scope = (managedAgentId: string, sessionId: string): NativeChatQueueScope => ({
  hostKey: 'local',
  binding: { agent: 'claude', sessionId, managedAgentId, cwd: '/projects/kingston' }
})
const executor = scope('executor', 'exec-session')
const manager = scope('manager', 'pm-session')
const otherExecutor = scope('executor-2', 'exec-2-session')

const directory = {
  organizationUnits: [
    { id: 'p', kind: 'team', projectId: 'proj', leadRoleId: 'pm' },
    { id: 'd', kind: 'department', projectId: 'repo', leadRoleId: 'lead' }
  ],
  roles: [
    { id: 'pm', organizationUnitId: 'p' },
    { id: 'exec', organizationUnitId: 'p' },
    { id: 'lead', organizationUnitId: 'd' },
    { id: 'dev', organizationUnitId: 'd' }
  ],
  profiles: [
    { agentId: 'manager', assignments: [{ roleIds: ['pm'] }] },
    { agentId: 'executor', assignments: [{ roleIds: ['exec'] }] },
    { agentId: 'executor-2', assignments: [{ roleIds: ['exec'] }] },
    { agentId: 'dept-lead', assignments: [{ roleIds: ['lead'] }] }
  ]
}

afterEach(() => configureNativeChatFolderPeers(() => false))

describe('project folder peers', () => {
  it('pairs a unit manager with its own members only', () => {
    expect(projectFolderPeers(directory, 'manager', 'executor')).toBe(true)
    expect(projectFolderPeers(directory, 'executor', 'manager')).toBe(true)
    expect(projectFolderPeers(directory, 'executor', 'executor-2')).toBe(false)
    expect(projectFolderPeers(directory, 'dept-lead', 'executor')).toBe(false)
  })

  it('lets the manager and executors share the project folder; executors still serialize', () => {
    const store = new NativeChatMessageQueueStore(':memory:')
    const since = new Date().toISOString()
    try {
      configureNativeChatFolderPeers((left, right) => projectFolderPeers(directory, left, right))
      store.putScopeState(executor, 'working', since)
      recordFolderWrite(executor.binding)
      expect(findNativeChatFolderHolder(store, manager)).toBeNull()
      expect(findNativeChatFolderHolder(store, otherExecutor)).toMatchObject({
        managedAgentId: 'executor'
      })
      store.putScopeState(executor, 'idle', since)
      store.putScopeState(manager, 'working', since)
      recordFolderWrite(manager.binding)
      expect(findNativeChatFolderHolder(store, executor)).toBeNull()
    } finally {
      store.close()
    }
  })
})
