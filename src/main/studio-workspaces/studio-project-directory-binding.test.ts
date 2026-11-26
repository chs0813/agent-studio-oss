import { describe, expect, it, vi } from 'vitest'
import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import { getProjectIdentityKey } from '../../shared/project-host-setup-projection'
import { getRepoMainWorktreeId } from '../../shared/worktree/id'
import { departmentDirectory } from '../studio-tickets/studio-ticket.fixture'
import { bindProjectDirectory } from './studio-project-directory-binding'

const repo = { id: 'repo-web', path: '/work/web' }

function directory(): ManagedAgentDirectorySnapshot {
  const base = departmentDirectory()
  return {
    ...base,
    organizationUnits: base.organizationUnits?.map((unit) =>
      unit.id === 'dev' ? { ...unit, projectId: getProjectIdentityKey(repo) } : unit
    )
  }
}

function agent(id: string, workspaceId: string) {
  return { id, workspaceId, workspacePath: '/old', disabled: false }
}

describe('binding a project department to its folder', () => {
  it('moves seated Agents through the guarded migration and reports a busy one', async () => {
    const target = getRepoMainWorktreeId(repo)
    const migrate = vi.fn(async (value: unknown) => {
      if (JSON.stringify(value).includes('"agentId":"eng"')) {
        throw new Error('studio_agent_workspace_busy')
      }
      return value
    })
    const result = await bindProjectDirectory(
      {
        directory,
        agents: () => [
          agent('lead', 'folder:lead'),
          agent('eng', 'folder:eng'),
          agent('done', target)
        ],
        repos: () => [repo],
        hostOf: () => 'local',
        migrate
      },
      { unitId: 'dev' }
    )
    expect(result).toEqual({
      bound: ['lead'],
      failed: [{ agentId: 'eng', reason: 'studio_agent_workspace_busy' }]
    })
    expect(migrate).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: 'lead',
        source: { workspaceId: 'folder:lead', hostId: 'local', workspacePath: '/old' },
        workspacePreparation: { kind: 'project-directory', departmentId: 'dev' }
      })
    )
  })

  it('refuses a unit without a project folder', async () => {
    await expect(
      bindProjectDirectory(
        {
          directory: departmentDirectory,
          agents: () => [],
          repos: () => [repo],
          hostOf: () => 'local',
          migrate: vi.fn()
        },
        { unitId: 'dev' }
      )
    ).rejects.toThrow('studio_project_directory_not_found')
  })
})
