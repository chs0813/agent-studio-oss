import { describe, expect, it } from 'vitest'
import {
  emptyDirectoryGovernance,
  type ManagedAgentDirectorySnapshot
} from './managed-agent-directory-types'
import { planDepartmentSeat } from './studio-department-seat'

function directory(
  overrides: Partial<ManagedAgentDirectorySnapshot> = {}
): ManagedAgentDirectorySnapshot {
  return {
    ...emptyDirectoryGovernance(),
    projects: [],
    revision: 4,
    organizationUnits: [
      { id: 'root', name: '组织', kind: 'group', parentId: null },
      { id: 'dev', name: '开发部', kind: 'department', parentId: 'root', leadRoleId: 'dev-lead' }
    ],
    roles: [{ id: 'dev-lead', name: '开发经理', responsibilities: '', organizationUnitId: 'dev' }],
    ...overrides
  }
}

describe('planDepartmentSeat', () => {
  it('seats the first Agent in the empty lead post without writing the structure', () => {
    expect(planDepartmentSeat(directory(), 'dev', { key: 'k', postName: '工程实现' })).toEqual({
      postId: 'dev-lead',
      lead: true,
      structure: null
    })
  })

  it('opens a staff post reporting to the lead once the lead is seated', () => {
    const seated = directory({
      profiles: [
        {
          agentId: 'lead-agent',
          revision: 1,
          assignments: [{ projectId: null, roleIds: ['dev-lead'], responsibilities: '' }]
        }
      ]
    })
    const seat = planDepartmentSeat(seated, 'dev', { key: 'k', postName: '工程实现' })
    expect(seat).toMatchObject({ postId: 'dev-member-k', lead: false })
    expect(seat.structure?.expectedRevision).toBe(4)
    expect(seat.structure?.roles.at(-1)).toEqual({
      id: 'dev-member-k',
      name: '工程实现',
      responsibilities: '',
      organizationUnitId: 'dev',
      managerRoleId: 'dev-lead'
    })
  })

  it('gives a hand-drawn department its lead post', () => {
    const bare = directory({
      organizationUnits: [{ id: 'ops', name: '运维', kind: 'department', parentId: null }],
      roles: []
    })
    const seat = planDepartmentSeat(bare, 'ops', { key: 'k', postName: '' })
    expect(seat).toMatchObject({ postId: 'ops-lead-k', lead: true })
    expect(seat.structure?.organizationUnits[0]?.leadRoleId).toBe('ops-lead-k')
  })

  it('refuses a group or a missing unit', () => {
    expect(() => planDepartmentSeat(directory(), 'root', { key: 'k', postName: '' })).toThrow(
      'studio_department_not_found'
    )
  })
})
