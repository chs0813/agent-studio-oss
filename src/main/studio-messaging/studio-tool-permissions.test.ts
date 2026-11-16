import { describe, expect, it } from 'vitest'
import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'
import { StudioRolePermissionsSchema } from '../../shared/studio-role-permissions'
import { resolveEffectivePermissions } from './studio-tool-permissions'
import { ManagedAgentRoleSchema } from '../../shared/managed-agent-directory-types'

function organization(): StudioOrganizationSnapshot {
  return {
    schemaVersion: 1,
    directoryRevision: 8,
    organizationUnits: [],
    roles: [
      { id: 'worker', name: 'Worker', responsibilities: '' },
      { id: 'manager', name: 'Manager', responsibilities: '' }
    ],
    agents: [
      {
        agentId: 'a',
        displayName: 'A',
        system: 'codex',
        workspaceId: 'w',
        assignments: [
          { projectId: 'p1', roleIds: ['worker'] },
          { projectId: 'p2', roleIds: ['manager'] }
        ]
      }
    ]
  }
}

describe('effective post permissions retain original owner authority', () => {
  it('keeps all unconfigured, unassigned and no-project actors on the original authorization path', () => {
    const snapshot = organization()
    for (const projectId of ['p1', 'p2', null]) {
      expect(
        resolveEffectivePermissions({
          snapshot,
          agentId: 'a',
          projectId,
          permissionId: 'studio_assign_ticket'
        })
      ).toMatchObject({ mode: 'legacy', policyRevision: 8 })
    }
    const agent = snapshot.agents[0]
    if (agent) {
      agent.assignments = []
    }
    expect(
      resolveEffectivePermissions({
        snapshot,
        agentId: 'a',
        projectId: null,
        permissionId: 'studio_assign_ticket'
      })
    ).toMatchObject({ mode: 'legacy' })
  })

  it('merges explicit deny before approval before allow only in the trusted project scope', () => {
    const snapshot = organization()
    const worker = snapshot.roles.find((role) => role.id === 'worker')
    const manager = snapshot.roles.find((role) => role.id === 'manager')
    if (!worker || !manager) {
      throw new Error('fixture roles missing')
    }
    worker.permissions = { studio_assign_ticket: 'allow' }
    worker.permissionSchemaVersion = 1
    manager.permissions = { studio_assign_ticket: 'deny' }
    manager.permissionSchemaVersion = 1
    expect(
      resolveEffectivePermissions({
        snapshot,
        agentId: 'a',
        projectId: 'p1',
        permissionId: 'studio_assign_ticket'
      })
    ).toMatchObject({ mode: 'allow', roleIds: ['worker'] })
    expect(
      resolveEffectivePermissions({
        snapshot,
        agentId: 'a',
        projectId: 'p2',
        permissionId: 'studio_assign_ticket'
      })
    ).toMatchObject({ mode: 'deny', roleIds: ['manager'] })
    snapshot.agents[0]?.assignments.push({ projectId: 'p1', roleIds: ['manager'] })
    expect(
      resolveEffectivePermissions({
        snapshot,
        agentId: 'a',
        projectId: 'p1',
        permissionId: 'studio_assign_ticket'
      })
    ).toMatchObject({ mode: 'deny' })
    manager.permissions.studio_assign_ticket = 'approval'
    expect(
      resolveEffectivePermissions({
        snapshot,
        agentId: 'a',
        projectId: 'p1',
        permissionId: 'studio_assign_ticket'
      })
    ).toMatchObject({ mode: 'approval' })
  })

  it('refuses a project write when explicit configuration exists but its project cannot be verified', () => {
    const snapshot = organization()
    const worker = snapshot.roles[0]
    if (!worker) {
      throw new Error('fixture role missing')
    }
    worker.permissions = { studio_assign_ticket: 'allow' }
    worker.permissionSchemaVersion = 1
    expect(
      resolveEffectivePermissions({
        snapshot,
        agentId: 'a',
        projectId: null,
        permissionId: 'studio_assign_ticket'
      })
    ).toMatchObject({ mode: 'deny', reason: 'project_unverifiable' })
  })

  it('rejects unknown IDs and denies disabled or missing identities', () => {
    expect(() => StudioRolePermissionsSchema.parse({ invented_permission: 'allow' })).toThrow()
    const snapshot = organization()
    const agent = snapshot.agents[0]
    if (agent) {
      agent.disabled = true
    }
    expect(
      resolveEffectivePermissions({
        snapshot,
        agentId: 'a',
        projectId: 'p1',
        permissionId: 'studio_assign_ticket'
      })
    ).toMatchObject({ mode: 'deny', reason: 'agent_unavailable' })
    expect(
      resolveEffectivePermissions({
        snapshot,
        agentId: 'missing',
        projectId: 'p1',
        permissionId: 'studio_assign_ticket'
      })
    ).toMatchObject({ mode: 'deny', reason: 'agent_unavailable' })
  })

  it('requires a supported version for explicit role settings and fails closed on unverifiable input', () => {
    const snapshot = organization()
    const role = snapshot.roles[0]
    if (!role) {
      throw new Error('fixture role missing')
    }
    role.permissions = { studio_assign_ticket: 'allow' }
    expect(ManagedAgentRoleSchema.safeParse(role).success).toBe(false)
    expect(
      resolveEffectivePermissions({
        snapshot,
        agentId: 'a',
        projectId: 'p1',
        permissionId: 'studio_assign_ticket'
      })
    ).toMatchObject({ mode: 'deny', reason: 'policy_unverifiable' })
    role.permissionSchemaVersion = 1
    expect(ManagedAgentRoleSchema.safeParse(role).success).toBe(true)
  })
})
