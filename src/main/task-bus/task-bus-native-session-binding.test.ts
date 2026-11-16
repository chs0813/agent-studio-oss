import { nativeSessionRef } from './task-bus-native-session'
import { describe, expect, it } from 'vitest'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { FolderWorkspace } from '../../shared/folder-workspace-types'
import type { Repo } from '../../shared/repo-types'
import type { ManagedAgentWorkspaceSource } from '../native-session/managed-agent-workspace-host'
import { nativeSessionBindingForManagedAgent } from './task-bus-native-session-binding'

const folder: FolderWorkspace = {
  id: 'notes',
  projectGroupId: 'project',
  name: 'Notes',
  folderPath: '/work/notes',
  linkedTask: null,
  comment: '',
  isArchived: false,
  isUnread: false,
  isPinned: false,
  sortOrder: 0,
  lastActivityAt: 0,
  createdAt: 0,
  updatedAt: 0
}
const repo: Repo = {
  id: 'repo',
  path: '/work/code',
  displayName: 'Code',
  badgeColor: '',
  addedAt: 0
}
const source: ManagedAgentWorkspaceSource = {
  getRepos: () => [repo],
  getFolderWorkspaces: () => [folder],
  getProjectGroups: () => [],
  getWorktreeMeta: () => undefined
}
function agent(system: ManagedAgentInstance['system'], workspaceId: string): ManagedAgentInstance {
  return {
    id: 'existing-agent',
    system,
    displayName: 'Executor',
    workspaceId,
    workspacePath: '/work/notes',
    createdAt: '2026-10-11',
    lastOpenedAt: null,
    tabId: null,
    providerSession: { key: 'session_id', id: 'original-session' },
    ...(system === 'grok' ? { launchModel: 'agent-gateway-auto' } : {})
  }
}

describe('Task Bus native workspace owner read-through', () => {
  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'workbuddy'] as const)(
    '%s reuses its original native identity in an owner-proven local folder',
    (system) => {
      const current = agent(system, 'folder:notes')
      const original = structuredClone(current)
      expect(nativeSessionBindingForManagedAgent(current, source)).toMatchObject({
        agent: system,
        sessionId: 'original-session',
        managedAgentId: current.id,
        cwd: '/work/notes'
      })
      expect(current).toEqual(original)
    }
  )
  it('accepts a Git workspace whose owner is local without requiring a Terminal tab', () => {
    expect(
      nativeSessionBindingForManagedAgent(agent('codex', 'repo::/work/code'), source)
    ).not.toBeNull()
  })
  it('keeps floating legacy bindings readable without inventing ownership for other workspaces', () => {
    expect(
      nativeSessionBindingForManagedAgent(agent('codex', 'global-floating-terminal'))
    ).not.toBeNull()
    expect(nativeSessionBindingForManagedAgent(agent('codex', 'folder:notes'))).toBeNull()
    expect(nativeSessionBindingForManagedAgent(agent('codex', 'missing::/work'), source)).toBeNull()
  })
  it('leaves SSH folder and runtime Git execution to their actual host', () => {
    expect(
      nativeSessionBindingForManagedAgent(agent('workbuddy', 'folder:notes'), {
        ...source,
        getFolderWorkspaces: () => [{ ...folder, connectionId: 'peer' }]
      })
    ).toBeNull()
    expect(
      nativeSessionBindingForManagedAgent(agent('codex', 'repo::/work/code'), {
        ...source,
        getRepos: () => [{ ...repo, executionHostId: 'runtime:peer' }]
      })
    ).toBeNull()
  })
})

it.each([
  ['claude', 'caa453f96dc6a7ce42fab73a'],
  ['codex', '496d619dceee0e16a9e9ba64'],
  ['grok', '77442cac8e8cf0c8b10441e5'],
  ['hermes', 'c50f94b9387d2baa65ee33f6'],
  ['openclaw', 'e4401c0b4d97380b5f7fff38'],
  ['opencode', 'd05ad71f256131b3acc745d7']
] as const)('preserves the recorded native session reference for %s', (agent, expected) => {
  const binding = { agent, sessionId: 'original-sid', managedAgentId: 'original-agent' }
  expect(nativeSessionRef(binding)).toBe(expected)
  expect(binding.sessionId).toBe('original-sid')
})
