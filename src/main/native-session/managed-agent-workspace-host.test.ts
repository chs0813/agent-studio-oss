import { describe, expect, it } from 'vitest'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../shared/constants'
import type { Repo } from '../../shared/repo-types'
import type { FolderWorkspace } from '../../shared/folder-workspace-types'
import { RoomV2RegistryContextResolver } from '../room-v2/room-v2-registry-context'
import {
  managedAgentWorkspaceHost,
  type ManagedAgentWorkspaceSource
} from './managed-agent-workspace-host'

const repo: Repo = {
  id: 'repo-a',
  path: '/work/app',
  displayName: 'App',
  badgeColor: '',
  addedAt: 0
}
const folder: FolderWorkspace = {
  id: 'folder-a',
  projectGroupId: 'group-a',
  name: 'Folder',
  folderPath: '/work',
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
const source: ManagedAgentWorkspaceSource = {
  getRepos: () => [repo],
  getFolderWorkspaces: () => [folder],
  getProjectGroups: () => [],
  getWorktreeMeta: () => undefined
}

describe('managed Agent workspace host read-through', () => {
  it('recognizes only the local floating sentinel without a workspace owner source', () => {
    expect(managedAgentWorkspaceHost(FLOATING_TERMINAL_WORKTREE_ID)).toBe('local')
    expect(managedAgentWorkspaceHost('repo-a::/work/app')).toBeNull()
  })
  it('reuses repo ownership for raw and scoped worktree IDs', () => {
    for (const id of ['repo-a::/work/app', 'worktree:repo-a::/work/app']) {
      expect(managedAgentWorkspaceHost(id, source)).toBe('local')
      expect(
        managedAgentWorkspaceHost(id, {
          ...source,
          getRepos: () => [{ ...repo, connectionId: 'box' }]
        })
      ).toBe('ssh:box')
    }
  })
  it('preserves runtime hosts and an explicit worktree pin over the repo host', () => {
    expect(
      managedAgentWorkspaceHost('repo-a::/work/app', {
        ...source,
        getWorktreeMeta: () => ({ hostId: 'runtime:peer' })
      })
    ).toBe('runtime:peer')
    expect(
      managedAgentWorkspaceHost('repo-a::/work/app', {
        ...source,
        getRepos: () => [{ ...repo, executionHostId: 'runtime:peer' }]
      })
    ).toBe('runtime:peer')
  })
  it('does not guess local for missing or rival repo owners', () => {
    expect(managedAgentWorkspaceHost('missing::/work/app', source)).toBeNull()
    expect(
      managedAgentWorkspaceHost('repo-a::/work/app', {
        ...source,
        getRepos: () => [repo, { ...repo, executionHostId: 'ssh:box' }]
      })
    ).toBeNull()
  })
  it('resolves folder-only workspaces without a Git repo and preserves explicit runtime pins', () => {
    expect(
      managedAgentWorkspaceHost('folder:folder-a', {
        ...source,
        getRepos: () => []
      })
    ).toBe('local')
    expect(
      managedAgentWorkspaceHost('folder:folder-a', {
        ...source,
        getFolderWorkspaces: () => [{ ...folder, executionHostId: 'runtime:peer' }]
      })
    ).toBe('runtime:peer')
  })
  it('uses folder SSH ownership and refuses mixed-host or missing folders', () => {
    expect(
      managedAgentWorkspaceHost('folder:folder-a', {
        ...source,
        getFolderWorkspaces: () => [{ ...folder, connectionId: 'box' }],
        getRepos: () => []
      })
    ).toBe('ssh:box')
    expect(
      managedAgentWorkspaceHost('folder:folder-a', {
        ...source,
        getRepos: () => [repo, { ...repo, id: 'repo-b', executionHostId: 'ssh:box' }]
      })
    ).toBeNull()
    expect(managedAgentWorkspaceHost('folder:missing', source)).toBeNull()
  })
  it.each(['ssh:box', 'runtime:peer', null] as const)(
    'refuses the actual local Room context before native owner lookup for host %s',
    (hostId) => {
      let nativeLookups = 0
      const resolver = new RoomV2RegistryContextResolver({
        listAgents: () => [
          {
            id: 'agent-a',
            system: 'codex',
            displayName: '主控',
            workspaceId: 'repo-a::/work/app',
            workspacePath: '/work/app',
            createdAt: '',
            lastOpenedAt: null,
            tabId: null,
            providerSession: { key: 'session_id', id: 'session-a' }
          }
        ],
        isLocalWorkspace: (id) =>
          managedAgentWorkspaceHost(id, {
            ...source,
            getRepos: () => (hostId ? [{ ...repo, executionHostId: hostId }] : [])
          }) === 'local',
        resolveNativeOwner: () => {
          nativeLookups++
          return null
        }
      })
      expect(resolver.resolve('agent-a')).toBeNull()
      expect(nativeLookups).toBe(0)
    }
  )
})

it.each(['preparing', 'failed'] as const)(
  'does not admit a %s Studio folder as an execution host',
  (studioSetup) => {
    expect(
      managedAgentWorkspaceHost('folder:folder-a', {
        ...source,
        getFolderWorkspaces: () => [{ ...folder, studioSetup }]
      })
    ).toBeNull()
  }
)
