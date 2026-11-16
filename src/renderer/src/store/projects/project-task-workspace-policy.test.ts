import { describe, expect, it } from 'vitest'
import type { Project } from '../../../../shared/project-types'
import { mergeUpdatedProjectCompatibilityProject } from './project-compatibility-core'
import { ProjectUpdate } from '../../../../shared/rpc-contract/project-runtime-params'

describe('project workspace policy compatibility and clearing', () => {
  it('clears the old UI value when the authoritative project update removed its policy', () => {
    const base: Project = {
      id: 'project',
      displayName: 'Project',
      badgeColor: '#9966ea',
      sourceRepoIds: ['repo'],
      createdAt: 1,
      updatedAt: 1,
      taskWorkspacePolicy: {
        mode: 'isolated_worktree',
        executorWorkspaceId: 'repo::tree',
        baseBranch: 'main'
      }
    }
    const { taskWorkspacePolicy: _old, ...updated } = base
    const merged = mergeUpdatedProjectCompatibilityProject(base, updated, {
      taskWorkspacePolicy: null
    })
    expect(merged.taskWorkspacePolicy).toBeUndefined()
    expect(base.taskWorkspacePolicy).toBeDefined()
    expect(merged.sourceRepoIds).toEqual(['repo'])
  })
  it('uses the original RPC settings contract and rejects invalid task workspace modes', () => {
    expect(
      ProjectUpdate.parse({
        projectId: 'project',
        updates: {
          taskWorkspacePolicy: {
            mode: 'isolated_worktree',
            executorWorkspaceId: 'repo::tree',
            baseBranch: 'main'
          }
        }
      }).updates.taskWorkspacePolicy?.mode
    ).toBe('isolated_worktree')
    expect(
      ProjectUpdate.safeParse({
        projectId: 'project',
        updates: { taskWorkspacePolicy: { mode: 'unknown' } }
      }).success
    ).toBe(false)
  })
})
