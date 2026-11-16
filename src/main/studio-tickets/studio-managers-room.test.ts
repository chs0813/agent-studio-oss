import { describe, expect, it, vi } from 'vitest'
import { emptyDirectoryGovernance } from '../../shared/managed-agent-directory-types'
import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'
import { setupManagersRoom } from './studio-managers-room'

const units = [
  { id: 'root', name: '组织', kind: 'group' as const, parentId: null },
  {
    id: 'tank',
    name: '智囊团',
    kind: 'department' as const,
    parentId: 'root',
    leadRoleId: 'tank-lead'
  },
  {
    id: 'dev',
    name: '开发部',
    kind: 'department' as const,
    parentId: 'root',
    leadRoleId: 'dev-lead'
  },
  {
    id: 'ops',
    name: '运维部',
    kind: 'department' as const,
    parentId: 'root',
    leadRoleId: 'ops-lead'
  }
]
const roles = [
  { id: 'tank-lead', name: '主持人', responsibilities: '', organizationUnitId: 'tank' },
  { id: 'dev-lead', name: '开发经理', responsibilities: '', organizationUnitId: 'dev' },
  { id: 'ops-lead', name: '运维经理', responsibilities: '', organizationUnitId: 'ops' }
]

function organization(seated: Record<string, string>): StudioOrganizationSnapshot {
  return {
    schemaVersion: 1,
    directoryRevision: 1,
    organizationUnits: units,
    roles,
    agents: Object.entries(seated).map(([roleId, agentId]) => ({
      agentId,
      displayName: agentId,
      system: 'claude',
      workspaceId: 'w',
      assignments: [{ projectId: null, roleIds: [roleId] }]
    }))
  }
}

function room(id: string, members: string[], status = 'active') {
  return {
    room: { id, status },
    members: members.map((agentId) => ({ agentId, status: 'active' }))
  }
}

function deps(seated: Record<string, string>, earlier: ReturnType<typeof room> | null) {
  return {
    directory: () => ({
      ...emptyDirectoryGovernance(),
      projects: [],
      organizationUnits: units,
      roles
    }),
    organization: () => organization(seated),
    rooms: {
      getRoom: vi.fn(() => earlier ?? room('missing', [])),
      createRoom: vi.fn(() => room('managers', [])),
      setMember: vi.fn(() => room('managers', []))
    },
    findRoomId: vi.fn(() => earlier?.room.id ?? null),
    grants: { issueGrant: vi.fn(), listGrants: vi.fn(() => []) }
  }
}

describe('setupManagersRoom', () => {
  it('waits until two departments have a seated lead', () => {
    const d = deps({ 'tank-lead': 'moderator' }, null)
    expect(setupManagersRoom(d)).toBeNull()
    expect(d.rooms.createRoom).not.toHaveBeenCalled()
  })

  it('creates one Room with every seated lead, skipping vacant departments', () => {
    const d = deps({ 'tank-lead': 'moderator', 'dev-lead': 'dev-manager' }, null)
    expect(setupManagersRoom(d)).toEqual({ roomId: 'managers' })
    expect(d.rooms.createRoom).toHaveBeenCalledWith(
      expect.objectContaining({ title: '部门经理群', memberAgentIds: ['moderator', 'dev-manager'] })
    )
    // Each manager may ask the others with @ in this Room.
    expect(d.grants.issueGrant.mock.calls.map(([request]) => request)).toEqual([
      expect.objectContaining({ roomId: 'managers', agentId: 'moderator' }),
      expect.objectContaining({ roomId: 'managers', agentId: 'dev-manager' })
    ])
  })

  it('adds a new lead to the existing Room and removes no one', () => {
    const d = deps(
      { 'tank-lead': 'moderator', 'dev-lead': 'dev-manager', 'ops-lead': 'ops-manager' },
      room('managers', ['moderator', 'dev-manager', 'former-manager'])
    )
    expect(setupManagersRoom(d)).toEqual({ roomId: 'managers' })
    expect(d.rooms.createRoom).not.toHaveBeenCalled()
    expect(d.rooms.setMember).toHaveBeenCalledTimes(1)
    expect(d.rooms.setMember).toHaveBeenCalledWith(
      expect.objectContaining({ roomId: 'managers', agentId: 'ops-manager', present: true })
    )
  })

  it('leaves a Room the operator archived alone', () => {
    const d = deps(
      { 'tank-lead': 'moderator', 'dev-lead': 'dev-manager' },
      room('managers', ['moderator'], 'archived')
    )
    expect(setupManagersRoom(d)).toBeNull()
    expect(d.rooms.createRoom).not.toHaveBeenCalled()
    expect(d.rooms.setMember).not.toHaveBeenCalled()
  })
})
