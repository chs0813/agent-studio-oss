import { describe, expect, it } from 'vitest'
import {
  emptyDirectoryGovernance,
  type ManagedAgentDirectorySnapshot
} from '../../../../shared/managed-agent-directory-types'
import {
  departmentApprovalPolicy,
  departmentMembers,
  departmentOf,
  managerApproverOf,
  otherDepartmentsOf,
  placementWrite
} from './department-members'

const profile = (agentId: string, roleIds: string[]) => ({
  agentId,
  revision: 1,
  assignments: [{ projectId: null, roleIds, responsibilities: '' }]
})

const snapshot: ManagedAgentDirectorySnapshot = {
  ...emptyDirectoryGovernance(),
  revision: 7,
  projects: [],
  organizationUnits: [
    { id: 'g', name: 'Group', kind: 'group', parentId: null },
    { id: 'a', name: 'Dept A', kind: 'department', parentId: 'g', leadRoleId: 'a-lead' },
    { id: 'b', name: 'Dept B', kind: 'department', parentId: 'g' }
  ],
  roles: [
    {
      id: 'a-lead',
      name: 'Lead',
      responsibilities: '',
      organizationUnitId: 'a',
      primaryAgentId: 'm'
    },
    {
      id: 'a-staff',
      name: 'Staff',
      responsibilities: '',
      organizationUnitId: 'a',
      managerRoleId: 'a-lead'
    }
  ],
  profiles: [profile('m', ['a-lead']), profile('s', ['a-staff'])]
}

describe('department members', () => {
  it('reads people and level from the posts', () => {
    expect(departmentMembers(snapshot, 'a')).toEqual([
      { agentId: 'm', level: 'manager' },
      { agentId: 's', level: 'staff' }
    ])
    expect(departmentOf(snapshot, 's')).toEqual({ unitId: 'a', level: 'staff' })
    expect(departmentOf(snapshot, 'x')).toBeNull()
  })

  it('lists the other departments an Agent still sits in', () => {
    const twice: ManagedAgentDirectorySnapshot = {
      ...snapshot,
      roles: [
        ...snapshot.roles,
        { id: 'b-staff', name: 'Staff', responsibilities: '', organizationUnitId: 'b' }
      ],
      profiles: [profile('m', ['a-lead']), profile('s', ['a-staff', 'b-staff'])]
    }
    expect(otherDepartmentsOf(twice, 's', 'b')).toEqual(['a'])
    expect(otherDepartmentsOf(twice, 's', 'a')).toEqual(['b'])
    expect(otherDepartmentsOf(twice, 'm', 'a')).toEqual([])
  })

  it('creates the posts of an empty department and moves members out of their old one', () => {
    let next = 0
    const placed = placementWrite(
      snapshot,
      'b',
      [
        { agentId: 's', level: 'manager' },
        { agentId: 'n', level: 'staff' }
      ],
      { lead: '经理', staff: '员工' },
      () => `new-${++next}`
    )
    expect(placed.leadRoleId).toBe('new-1')
    expect(placed.staffRoleIds).toEqual(['new-2'])
    const { write } = placed
    expect(write.expectedRevision).toBe(7)
    expect(write.organizationUnits.find((unit) => unit.id === 'b')?.leadRoleId).toBe('new-1')
    expect(write.roles.find((role) => role.id === 'new-1')).toMatchObject({
      name: '经理',
      organizationUnitId: 'b',
      primaryAgentId: 's'
    })
    expect(write.roles.find((role) => role.id === 'new-2')).toMatchObject({
      name: '员工',
      managerRoleId: 'new-1'
    })
    expect(write.appointments).toEqual(
      expect.arrayContaining([
        { roleId: 'new-1', projectId: null, agentIds: ['s'] },
        { roleId: 'new-2', projectId: null, agentIds: ['n'] },
        { roleId: 'a-staff', projectId: null, agentIds: [] }
      ])
    )
  })

  it('swaps levels inside a department and keeps the lead primary seated', () => {
    const { write } = placementWrite(
      snapshot,
      'a',
      [
        { agentId: 's', level: 'manager' },
        { agentId: 'm', level: 'staff' }
      ],
      { lead: '经理', staff: '员工' }
    )
    expect(write.appointments).toEqual(
      expect.arrayContaining([
        { roleId: 'a-lead', projectId: null, agentIds: ['s'] },
        { roleId: 'a-staff', projectId: null, agentIds: ['m'] }
      ])
    )
    expect(write.roles.find((role) => role.id === 'a-lead')?.primaryAgentId).toBe('s')
    expect(write.roles).toHaveLength(2)
  })

  it('lets staff answer to the manager and the manager to the chosen approver', () => {
    const policy = departmentApprovalPolicy(undefined, 'a-lead', ['a-staff'], 'chief')
    expect(policy.byRole?.['a-staff']?.permission).toEqual({
      mode: 'superior',
      approver: 'superior'
    })
    expect(managerApproverOf(policy, 'a-lead')).toBe('chief')
    const user = departmentApprovalPolicy(policy, 'a-lead', ['a-staff'], 'user')
    expect(managerApproverOf(user, 'a-lead')).toBe('user')
    expect(managerApproverOf(undefined, 'a-lead')).toBe('superior')
  })
})
