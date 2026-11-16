import { describe, expect, it } from 'vitest'
import { findStudioContacts } from './studio-contact-directory'
import type { StudioOrganizationSnapshot } from './studio-organization-read'

const snapshot: StudioOrganizationSnapshot = {
  schemaVersion: 1,
  directoryRevision: 3,
  organizationUnits: [{ id: 'dev', name: '开发部', kind: 'department', parentId: null }],
  roles: [
    { id: 'lead', name: '开发经理', responsibilities: '规划与验收', organizationUnitId: 'dev' },
    {
      id: 'coder',
      name: '工程实现',
      responsibilities: '编写前端与后端代码',
      organizationUnitId: 'dev'
    }
  ],
  agents: [
    {
      agentId: 'claude-1',
      displayName: '开发主管',
      system: 'claude',
      workspaceId: 'w',
      assignments: [{ projectId: null, roleIds: ['lead'] }]
    },
    {
      agentId: 'codex-1',
      displayName: '开发 · Codex',
      system: 'codex',
      workspaceId: 'w',
      assignments: [{ projectId: 'p1', roleIds: ['coder'] }]
    },
    {
      agentId: 'off',
      displayName: '停用',
      disabled: true,
      system: 'codex',
      workspaceId: 'w',
      assignments: [{ projectId: null, roleIds: ['coder'] }]
    }
  ]
}

describe('findStudioContacts', () => {
  it('ranks the Agent whose post and duties match the work, and says how to reach it', () => {
    const result = findStudioContacts(snapshot, { query: '前端 代码' }, ['claude-1'])
    expect(result.contacts.map((card) => card.agentId)).toEqual(['codex-1'])
    expect(result.contacts[0]).toMatchObject({
      departments: ['开发部'],
      posts: [{ name: '工程实现', duties: '编写前端与后端代码' }],
      projects: ['p1'],
      reach: { inRoom: false, viaDepartment: '开发部' }
    })
  })

  it('offers @name for a Room member and never lists a disabled Agent', () => {
    const result = findStudioContacts(snapshot, { query: '开发' }, ['claude-1'])
    expect(result.contacts.map((card) => card.agentId)).toEqual(['claude-1', 'codex-1'])
    expect(result.contacts[0]?.reach).toEqual({ inRoom: true, mention: '@开发主管' })
  })

  it('lists everyone briefly without duties when no query is given', () => {
    const result = findStudioContacts(snapshot, {}, [])
    expect(result.contacts).toHaveLength(2)
    expect(result.contacts[1]?.posts).toEqual([{ name: '工程实现' }])
  })

  it('limits to a project, keeping Agents that serve every project', () => {
    const result = findStudioContacts(snapshot, { projectId: 'p2' }, [])
    expect(result.contacts.map((card) => card.agentId)).toEqual(['claude-1'])
  })
})
