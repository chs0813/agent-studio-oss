import { emptyDirectoryGovernance } from '../../shared/managed-agent-directory-types'
import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import type { RoomV2Snapshot } from '../../shared/room-v2-api-types'
import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'
import type { RoomV2, RoomV2Member } from '../../shared/room-v2-types'

const at = '2026-10-28T00:00:00.000Z'

/** A development department with a seated lead and engineer, inside one group. */
export function departmentDirectory(roomId: string | null = null): ManagedAgentDirectorySnapshot {
  return {
    ...emptyDirectoryGovernance(),
    revision: 3,
    projects: [{ id: 'web', displayName: 'Web' }],
    organizationUnits: [
      { id: 'root', name: '公司', kind: 'group', parentId: null },
      {
        id: 'dev',
        name: '开发部',
        kind: 'department',
        parentId: 'root',
        leadRoleId: 'dev-lead',
        roomId
      }
    ],
    roles: [
      {
        id: 'dev-lead',
        name: '开发经理',
        responsibilities: '',
        organizationUnitId: 'dev',
        primaryAgentId: 'lead'
      },
      { id: 'dev-eng', name: '工程师', responsibilities: '', organizationUnitId: 'dev' }
    ],
    structurePositions: [],
    profiles: [
      {
        agentId: 'lead',
        revision: 1,
        assignments: [{ projectId: null, roleIds: ['dev-lead'], responsibilities: '' }]
      },
      {
        agentId: 'eng',
        revision: 1,
        assignments: [{ projectId: null, roleIds: ['dev-eng'], responsibilities: '' }]
      },
      { agentId: 'other', revision: 1, assignments: [] }
    ]
  }
}

export function organizationOf(
  directory: ManagedAgentDirectorySnapshot
): StudioOrganizationSnapshot {
  return {
    schemaVersion: 1,
    directoryRevision: directory.revision,
    organizationUnits: directory.organizationUnits ?? [],
    roles: directory.roles,
    agents: directory.profiles.map((profile) => ({
      agentId: profile.agentId,
      displayName: profile.agentId,
      system: 'codex',
      workspaceId: 'folder',
      assignments: profile.assignments
    }))
  }
}

export function room(id: string): RoomV2 {
  return {
    schemaVersion: 2,
    id,
    idempotencyKey: id,
    kind: 'group',
    title: id,
    status: 'active',
    defaultPolicy: 'bounded_discussion',
    createdBy: { kind: 'operator', id: 'owner' },
    createdAt: at,
    updatedAt: at
  }
}

export function member(roomId: string, agentId: string): RoomV2Member {
  return { schemaVersion: 2, roomId, agentId, role: 'member', status: 'active', joinedAt: at }
}

export function roomSnapshot(id: string, members: RoomV2Member[] = []): RoomV2Snapshot {
  return { room: room(id), members, attentionItems: [] }
}
