import { describe, expect, it } from 'vitest'
import { managedAgentWorkspaceOptions } from './managed-agent-workspace-catalog'

const worktree = {
  id: 'repo::tree',
  repoId: 'repo',
  displayName: 'Code',
  path: '/code',
  hostId: 'local' as const,
  isArchived: false
}
const folder = {
  id: 'notes',
  projectGroupId: 'project',
  name: 'Notes',
  folderPath: '/notes',
  executionHostId: 'ssh:host' as const,
  isArchived: false
}
const state = {
  repos: [{ id: 'repo', executionHostId: 'local' as const }],
  projectGroups: [{ id: 'project', executionHostId: 'ssh:host' as const }],
  worktreesByRepo: { repo: [worktree] },
  folderWorkspaces: [folder]
}

describe('managed Agent default workspace catalog', () => {
  it('uses both original folder and Git catalogs with their proven execution owners', () => {
    expect(managedAgentWorkspaceOptions(state)).toEqual([
      {
        id: worktree.id,
        displayName: 'Code · local',
        path: '/code',
        repoId: 'repo',
        executionHostId: 'local'
      },
      {
        id: 'folder:notes',
        displayName: 'Notes · ssh:host',
        path: '/notes',
        repoId: null,
        executionHostId: 'ssh:host'
      }
    ])
  })
  it('excludes archived choices without deleting any catalog rows', () => {
    expect(
      managedAgentWorkspaceOptions({
        ...state,
        folderWorkspaces: [{ ...folder, isArchived: true }],
        worktreesByRepo: { repo: [{ ...worktree, isArchived: true }] }
      })
    ).toEqual([])
    expect(state.folderWorkspaces).toHaveLength(1)
  })
  it('deduplicates the same owner but never guesses between identical IDs on different hosts', () => {
    expect(
      managedAgentWorkspaceOptions({
        ...state,
        folderWorkspaces: [],
        worktreesByRepo: { repo: [worktree, worktree] }
      })
    ).toHaveLength(1)
    expect(
      managedAgentWorkspaceOptions({
        ...state,
        folderWorkspaces: [],
        worktreesByRepo: {
          repo: [worktree, { ...worktree, hostId: 'ssh:host' }]
        }
      })
    ).toEqual([])
  })
})

it('does not offer incomplete Studio directories as Agent defaults', () => {
  for (const studioSetup of ['preparing', 'failed'] as const) {
    const options = managedAgentWorkspaceOptions({
      ...state,
      folderWorkspaces: [{ ...folder, studioSetup }]
    })
    expect(options.some((row) => row.id === 'folder:notes')).toBe(false)
  }
  const options = managedAgentWorkspaceOptions({
    ...state,
    folderWorkspaces: [{ ...folder, studioSetup: 'ready' }]
  })
  expect(options.some((row) => row.id === 'folder:notes')).toBe(true)
})
