import { describe, expect, it, vi } from 'vitest'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { createStudioOrganizationReader } from '../organization/studio-organization-reader'
import { StudioOrganizationAdmin } from '../studio-tickets/studio-organization-admin'
import { departmentDirectory } from '../studio-tickets/studio-ticket.fixture'
import { setMemberWorkspace } from './studio-member-workspace'

function fixture() {
  const directory = departmentDirectory()
  directory.organizationUnits?.push({
    id: 'ops',
    name: '运维部',
    kind: 'department',
    parentId: 'root',
    leadRoleId: null
  })
  const agents: ManagedAgentInstance[] = ['lead', 'eng', 'other'].map((id) => ({
    id,
    displayName: id,
    system: 'codex',
    workspaceId: `folder-${id}`,
    workspacePath: `/old/${id}`,
    createdAt: '',
    lastOpenedAt: null,
    tabId: null
  }))
  const organization = createStudioOrganizationReader({
    getManagedAgentDirectory: () => directory,
    getManagedAgentInstances: () => agents
  })
  const admin = new StudioOrganizationAdmin({
    directory: () => directory,
    organization,
    saveStructure: () => {
      throw new Error('unexpected structure write')
    }
  })
  const migrate = vi.fn(async (value: unknown) => {
    const source = agents.find((agent) => agent.id === 'eng')
    if (!source) {
      throw new Error('missing')
    }
    return {
      instance: { ...source, workspaceId: 'project', workspacePath: '/project' },
      previousWorkspace: {
        workspaceId: source.workspaceId,
        hostId: 'local',
        workspacePath: '/old/eng'
      },
      privateExecutionState: 'not_bound' as const,
      value
    }
  })
  return {
    authorize: (id: string) => admin.authorize(id),
    directory: () => directory,
    organization,
    agents: () => agents,
    hostOf: () => 'local',
    migrate
  }
}

const input = {
  roleId: 'dev-eng',
  agentId: 'eng',
  workspace: { kind: 'project-directory', departmentId: 'dev' }
}

describe('a lead moving a member working directory', () => {
  it('moves a member of the lead own unit through the guarded migration', async () => {
    const f = fixture()
    await expect(setMemberWorkspace(f, 'lead', input)).resolves.toEqual({
      agentId: 'eng',
      workspacePath: '/project',
      previousWorkspacePath: '/old/eng',
      privateExecutionState: 'not_bound'
    })
    expect(f.migrate).toHaveBeenCalledWith({
      agentId: 'eng',
      expectedRevision: 3,
      source: { workspaceId: 'folder-eng', hostId: 'local', workspacePath: '/old/eng' },
      workspacePreparation: { kind: 'project-directory', departmentId: 'dev' }
    })
  })

  it('refuses members, units and posts outside the lead jurisdiction', async () => {
    const f = fixture()
    await expect(setMemberWorkspace(f, 'eng', input)).rejects.toThrow(
      'studio_organization_admin_denied'
    )
    await expect(
      setMemberWorkspace(f, 'lead', {
        ...input,
        workspace: { kind: 'project-directory', departmentId: 'ops' }
      })
    ).rejects.toThrow('studio_outside_jurisdiction')
    await expect(setMemberWorkspace(f, 'lead', { ...input, agentId: 'other' })).rejects.toThrow(
      'studio_member_workspace_holder_missing'
    )
    expect(f.migrate).not.toHaveBeenCalled()
  })
})
