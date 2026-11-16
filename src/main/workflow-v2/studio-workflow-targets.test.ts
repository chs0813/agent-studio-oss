import { afterEach, expect, it } from 'vitest'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { FolderWorkspace } from '../../shared/folder-workspace-types'
import type { Repo } from '../../shared/repo-types'
import type { WorkflowDefinitionV2 } from '../../shared/agent-studio/workflow-v2-types'
import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'
import { resolveStudioWorkflowTargets } from './studio-workflow-targets'

const directories: string[] = []
afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})
function fixture() {
  const path = mkdtempSync(join(tmpdir(), 'studio-workflow-target-'))
  directories.push(path)
  const agent: ManagedAgentInstance = {
    id: 'staff',
    system: 'claude',
    displayName: 'Staff',
    workspaceId: 'global-floating-terminal',
    workspacePath: path,
    createdAt: '',
    lastOpenedAt: null,
    tabId: null
  }
  const organization: StudioOrganizationSnapshot = {
    schemaVersion: 1,
    directoryRevision: 4,
    organizationUnits: [
      {
        id: 'dept',
        name: 'Development',
        kind: 'department',
        parentId: null,
        leadRoleId: 'engineer'
      }
    ],
    roles: [{ id: 'engineer', name: 'Engineer', responsibilities: '' }],
    agents: [
      {
        agentId: agent.id,
        displayName: agent.displayName,
        system: agent.system,
        workspaceId: agent.workspaceId,
        assignments: [{ projectId: null, roleIds: ['engineer'] }]
      }
    ]
  }
  const definition: WorkflowDefinitionV2 = {
    schemaVersion: 2,
    workflowId: 'flow',
    version: 1,
    lifecycle: 'published',
    title: 'Work',
    inputSchema: {},
    outputSchema: {},
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      {
        id: 'work',
        type: 'agent_task',
        typeVersion: 1,
        title: 'Work',
        config: {
          target: { mode: 'role', roleId: 'engineer' },
          promptTemplate: 'Implement',
          bindings: {},
          output: { mode: 'reply_ref' },
          retryPolicy: { maxAttempts: 1, backoff: 'none' }
        }
      },
      { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
    ],
    edges: [
      {
        id: 'one',
        source: { nodeId: 'start', port: 'output' },
        target: { nodeId: 'work', port: 'input' }
      },
      {
        id: 'two',
        source: { nodeId: 'work', port: 'result' },
        target: { nodeId: 'end', port: 'input' }
      }
    ]
  }
  return {
    path,
    agent,
    organization,
    definition,
    agents: { getManagedAgentInstances: () => [agent] },
    projectId: null
  }
}

it('resolves the original post into a runtime plan without rewriting the published definition', () => {
  const f = fixture()
  const result = resolveStudioWorkflowTargets(f)
  expect(result.targets).toEqual([
    {
      nodeId: 'work',
      agentId: 'staff',
      workspaceId: f.agent.workspaceId,
      hostId: 'local',
      provider: 'claude',
      approvedRoot: realpathSync(f.path)
    }
  ])
  expect(result.plan.nodes.find((node) => node.id === 'work')?.config.target).toEqual({
    mode: 'fixed_agent',
    agentId: 'staff'
  })
  expect(f.definition.nodes.find((node) => node.id === 'work')?.config.target).toEqual({
    mode: 'role',
    roleId: 'engineer'
  })
})

it('resolves a department through its original lead post', () => {
  const f = fixture()
  f.definition.nodes = f.definition.nodes.map((node) =>
    node.id === 'work'
      ? {
          ...node,
          config: {
            ...node.config,
            target: { mode: 'department', unitId: 'dept' }
          }
        }
      : node
  )
  expect(resolveStudioWorkflowTargets(f).targets[0]?.agentId).toBe('staff')
})

it('does not borrow group appointments for a project-scoped run', () => {
  const f = fixture()
  expect(() => resolveStudioWorkflowTargets({ ...f, projectId: 'project' })).toThrow(
    'workflow_target_scope_mismatch'
  )
})

it('refuses ambiguous or disabled holders instead of picking another execution system', () => {
  const f = fixture()
  const holder = f.organization.agents[0]
  if (!holder) {
    throw new Error('missing test holder')
  }
  f.organization.agents.push({ ...holder, agentId: 'other', system: 'codex' })
  expect(() => resolveStudioWorkflowTargets(f)).toThrow('workflow_role_ambiguous')
  f.organization.agents.pop()
  f.agent.disabled = true
  expect(() => resolveStudioWorkflowTargets(f)).toThrow('workflow_target_agent_unavailable')
})

it.each(['folder', 'worktree'])(
  'reads the original %s host owner and blocks SSH or unknown hosts',
  (kind) => {
    const f = fixture()
    const repo: Repo = { id: 'repo', path: f.path, displayName: 'Repo', badgeColor: '', addedAt: 0 }
    const folder: FolderWorkspace = {
      id: 'folder',
      projectGroupId: 'group',
      name: 'Folder',
      folderPath: f.path,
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
    f.agent.workspaceId = kind === 'folder' ? 'folder:folder' : `repo::${f.path}`
    expect(() => resolveStudioWorkflowTargets(f)).toThrow('workflow_target_host_unavailable')
    const input = {
      ...f,
      agents: {
        ...f.agents,
        getRepos: () => [repo],
        getFolderWorkspaces: () => [folder],
        getProjectGroups: () => [],
        getWorktreeMeta: () => undefined
      }
    }
    expect(resolveStudioWorkflowTargets(input).targets[0]?.hostId).toBe('local')
    repo.executionHostId = 'ssh:box'
    folder.connectionId = 'box'
    expect(() => resolveStudioWorkflowTargets(input)).toThrow(
      'workflow_target_remote_host_unavailable'
    )
  }
)
