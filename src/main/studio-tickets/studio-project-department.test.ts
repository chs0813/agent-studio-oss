import { describe, expect, it, vi } from 'vitest'
import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import { getProjectIdentityKey } from '../../shared/project-host-setup-projection'
import { createProjectDepartment } from './studio-project-department'
import { departmentDirectory } from './studio-ticket.fixture'

const repo = { id: 'repo-yongan', path: '/work/yongan' }

function deps(directory: ManagedAgentDirectorySnapshot) {
  return {
    directory: () => directory,
    saveStructure: vi.fn((_write: unknown) => directory),
    repos: () => [repo]
  }
}

describe('creating a project department', () => {
  it('adds the unit with a 项目经理 lead and a 项目执行 post bound to the project', () => {
    const d = deps(departmentDirectory())
    const { unitId } = createProjectDepartment(d, {
      parentId: 'dev',
      name: '永安检测',
      repoId: repo.id
    })
    const write = d.saveStructure.mock.calls[0]?.[0]
    expect(write).toMatchObject({
      expectedRevision: 3,
      organizationUnits: expect.arrayContaining([
        expect.objectContaining({
          id: unitId,
          kind: 'team',
          parentId: 'dev',
          leadRoleId: `${unitId}-post-0`,
          projectId: getProjectIdentityKey(repo)
        })
      ]),
      roles: expect.arrayContaining([
        expect.objectContaining({
          id: `${unitId}-post-0`,
          name: '项目经理',
          managerRoleId: 'dev-lead'
        }),
        expect.objectContaining({
          id: `${unitId}-post-1`,
          name: '项目执行',
          managerRoleId: `${unitId}-post-0`
        })
      ])
    })
  })

  it('returns a same-named unit and only attaches the missing project', () => {
    const base = departmentDirectory()
    const d = deps({
      ...base,
      organizationUnits: [
        ...(base.organizationUnits ?? []),
        { id: 'old', name: '永安检测', kind: 'team', parentId: 'dev' }
      ]
    })
    expect(
      createProjectDepartment(d, { parentId: 'dev', name: '永安检测', repoId: repo.id })
    ).toEqual({ unitId: 'old' })
    expect(d.saveStructure).toHaveBeenCalledOnce()
    expect(d.saveStructure.mock.calls[0]?.[0]).toMatchObject({
      organizationUnits: expect.arrayContaining([
        expect.objectContaining({ id: 'old', projectId: getProjectIdentityKey(repo) })
      ])
    })
  })

  it('accepts the project id the project picker sends, not only the repo id', () => {
    const base = departmentDirectory()
    const d = deps({
      ...base,
      organizationUnits: [
        ...(base.organizationUnits ?? []),
        { id: 'merz', name: '长江机床出海-MERZ', kind: 'team', parentId: 'dev' }
      ]
    })
    expect(
      createProjectDepartment(d, {
        parentId: 'dev',
        name: '长江机床出海-MERZ',
        repoId: getProjectIdentityKey(repo)
      })
    ).toEqual({ unitId: 'merz' })
    expect(d.saveStructure.mock.calls[0]?.[0]).toMatchObject({
      organizationUnits: expect.arrayContaining([
        expect.objectContaining({ id: 'merz', projectId: getProjectIdentityKey(repo) })
      ])
    })
  })

  it('refuses an unknown folder or parent without writing', () => {
    const d = deps(departmentDirectory())
    expect(() =>
      createProjectDepartment(d, { parentId: 'dev', name: 'x', repoId: 'missing' })
    ).toThrow('studio_project_directory_not_found')
    expect(() =>
      createProjectDepartment(d, { parentId: 'nope', name: 'x', repoId: repo.id })
    ).toThrow('managed_agent_structure_parent_not_found')
    expect(d.saveStructure).not.toHaveBeenCalled()
  })
})
