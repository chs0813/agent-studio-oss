import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'

export function approvalPolicyOrganization(): StudioOrganizationSnapshot {
  return {
    schemaVersion: 1,
    directoryRevision: 12,
    organizationUnits: [
      { id: 'group', name: 'Group', kind: 'group', parentId: null, leadRoleId: 'chief' }
    ],
    roles: [
      { id: 'worker', name: 'Worker', responsibilities: '', managerRoleId: 'manager' },
      { id: 'manager', name: 'Manager', responsibilities: '', managerRoleId: 'chief' },
      { id: 'chief', name: 'Chief', responsibilities: '', organizationUnitId: 'group' }
    ],
    agents: [
      {
        agentId: 'alice',
        displayName: 'Alice',
        system: 'claude',
        workspaceId: 'a',
        assignments: [{ projectId: 'p1', roleIds: ['worker'] }]
      },
      {
        agentId: 'bob',
        displayName: 'Bob',
        system: 'codex',
        workspaceId: 'b',
        assignments: [{ projectId: 'p1', roleIds: ['manager'] }]
      },
      {
        agentId: 'ceo',
        displayName: 'CEO',
        system: 'grok',
        workspaceId: 'c',
        assignments: [{ projectId: null, roleIds: ['chief'] }]
      }
    ]
  }
}
