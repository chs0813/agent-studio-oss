import { describe, expect, it } from 'vitest'
import {
  emptyDirectoryGovernance,
  ManagedAgentStructureWriteSchema,
  type ManagedAgentDirectorySnapshot,
  type ManagedAgentStructureWrite
} from '../../shared/managed-agent-directory-types'
import { assertDirectoryStructure } from '../../shared/managed-agent-structure-validation'
import { createDepartment } from './studio-department-create'
import { departmentDirectory } from './studio-ticket.fixture'

const empty = (): ManagedAgentDirectorySnapshot => ({ ...emptyDirectoryGovernance(), projects: [] })

function run(directory: ManagedAgentDirectorySnapshot, input: unknown) {
  const writes: ManagedAgentStructureWrite[] = []
  const result = createDepartment(
    {
      directory: () => directory,
      saveStructure: (write) => {
        writes.push(ManagedAgentStructureWriteSchema.parse(write))
        return directory
      }
    },
    input
  )
  return { ...result, write: writes[0] }
}

describe('creating a department the think tank asked for', () => {
  it('adds a root and a lone manager who decides how to staff the work', () => {
    const { unitId, write } = run(empty(), { name: '运维部', purpose: '保证系统稳定' })
    const unit = write?.organizationUnits.find((entry) => entry.id === unitId)
    expect(write?.organizationUnits[0]).toMatchObject({ kind: 'group', parentId: null })
    expect(unit).toMatchObject({
      name: '运维部',
      kind: 'department',
      leadRoleId: `${unitId}-post-0`
    })
    const posts = write?.roles.filter((role) => role.organizationUnitId === unitId) ?? []
    expect(posts.map((post) => [post.name, post.suggestedRoleTemplateId])).toEqual([
      ['运维部经理', 'edict.gongbu']
    ])
    expect(posts[0]?.responsibilities).toContain('保证系统稳定')
    expect(posts[0]?.responsibilities).toContain('studio_request_hire')
    expect(() =>
      assertDirectoryStructure({
        ...empty(),
        roles: write?.roles ?? [],
        organizationUnits: write?.organizationUnits ?? []
      })
    ).not.toThrow()
  })

  it('returns an existing department instead of adding a second one', () => {
    const { unitId, write } = run(departmentDirectory(), { name: '开发部' })
    expect(unitId).toBe('dev')
    expect(write).toBeUndefined()
  })

  it('gives the think tank three seats and marks the organization-wide functions once', () => {
    const tank = run(empty(), { name: '智囊团' })
    expect(tank.write?.organizationUnits.at(-1)?.function).toBe('think_tank')
    expect(
      tank.write?.roles.filter((role) => role.organizationUnitId === tank.unitId)
    ).toHaveLength(3)
    const bd = run(empty(), { name: '商业开发部' })
    expect(bd.write?.organizationUnits.at(-1)?.function).toBe('business_development')
    expect(bd.write?.roles.at(-1)?.responsibilities).toContain('studio_submit_proposal')
    expect(bd.write?.organizationUnits.at(-1)?.routines).toEqual([
      expect.objectContaining({ title: '每周商机搜寻', schedule: '0 9 * * 1', review: 'auto' })
    ])
  })

  it('gives an unknown department a lead and a member post under the existing root', () => {
    const { write } = run(departmentDirectory(), { name: '电商部' })
    expect(write?.roles.slice(-1).map((role) => role.name)).toEqual(['电商部经理'])
    expect(write?.organizationUnits.at(-1)?.parentId).toBe('root')
  })
})
