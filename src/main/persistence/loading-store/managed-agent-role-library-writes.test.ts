import { describe, expect, it } from 'vitest'
import { emptyDirectoryGovernance } from '../../../shared/managed-agent-directory-types'
import {
  currentRoleTemplates,
  findRoleTemplate,
  roleTemplateUpdate
} from '../../../shared/role-library'
import { prepareRoleTemplateWrite } from './managed-agent-role-library-writes'
import { validateManagedAgentTemplate } from './managed-agent-role-template-validation'
import { withSeatLeads } from './managed-agent-seat-leads'

describe('custom roles in the role library', () => {
  const created = prepareRoleTemplateWrite(
    { name: 'Copywriter', content: 'Write short posts.', expectedRevision: 0 },
    emptyDirectoryGovernance(),
    1
  )
  const role = created.roleTemplates![0]!

  it('creates a role at version 1 that an Agent can pin', () => {
    expect(role.id).toMatch(/^custom\./)
    expect(role.versions.map((v) => v.version)).toEqual(['1'])
    const pinned = findRoleTemplate(role.id, '1', created.roleTemplates)
    expect(pinned?.group).toBe('custom')
    expect(() =>
      validateManagedAgentTemplate(
        'claude',
        { templateId: role.id, version: '1', contentHash: role.versions[0]!.contentHash },
        created.roleTemplates
      )
    ).not.toThrow()
  })

  it('adds a version only when the text changes, keeps the old one, and offers the update', () => {
    const renamed = prepareRoleTemplateWrite(
      { id: role.id, name: 'Writer', content: 'Write short posts.', expectedRevision: 1 },
      created,
      2
    )
    expect(renamed.roleTemplates![0]!.versions).toHaveLength(1)
    const edited = prepareRoleTemplateWrite(
      {
        id: role.id,
        name: 'Writer',
        content: 'Write short posts with sources.',
        expectedRevision: 2
      },
      renamed,
      3
    )
    const custom = edited.roleTemplates
    expect(custom![0]!.versions.map((v) => v.version)).toEqual(['1', '2'])
    expect(findRoleTemplate(role.id, '1', custom)?.content).toBe('Write short posts.')
    expect(currentRoleTemplates(custom).find((e) => e.id === role.id)?.version).toBe('2')
    expect(roleTemplateUpdate({ templateId: role.id, version: '1' }, custom)?.version).toBe('2')
    expect(roleTemplateUpdate({ templateId: role.id, version: '2' }, custom)).toBeNull()
  })

  it('refuses stale revisions, unknown roles and duplicate names', () => {
    expect(() =>
      prepareRoleTemplateWrite({ name: 'X', content: 'y', expectedRevision: 0 }, created, 2)
    ).toThrow('managed_agent_directory_revision_conflict')
    expect(() =>
      prepareRoleTemplateWrite(
        { id: 'custom.missing', name: 'X', content: 'y', expectedRevision: 1 },
        created,
        2
      )
    ).toThrow('role_template_not_found')
    expect(() =>
      prepareRoleTemplateWrite(
        { name: 'copywriter', content: 'y', expectedRevision: 1 },
        created,
        2
      )
    ).toThrow('role_template_name_conflict')
  })

  it('rejects a pinned custom version whose text no longer matches', () => {
    expect(() =>
      validateManagedAgentTemplate(
        'codex',
        { templateId: role.id, version: '1', contentHash: 'f'.repeat(64) },
        created.roleTemplates
      )
    ).toThrow('managed_agent_role_template_invalid')
  })
})

describe('post leads follow seats', () => {
  const base = {
    ...emptyDirectoryGovernance(),
    roles: [{ id: 'dev', name: 'Dev', responsibilities: '' }],
    profiles: [
      {
        agentId: 'a',
        revision: 1,
        assignments: [{ projectId: null, roleIds: ['dev'], responsibilities: '' }]
      },
      {
        agentId: 'b',
        revision: 1,
        assignments: [{ projectId: null, roleIds: ['dev'], responsibilities: '' }]
      }
    ]
  }
  it('makes the first seat the lead and hands the post on when the lead leaves', () => {
    const led = withSeatLeads(base, 'a', base.profiles[0]!.assignments)
    expect(led.roles[0]!.primaryAgentId).toBe('a')
    const left = withSeatLeads(
      { ...led, profiles: [{ ...base.profiles[0]!, assignments: [] }, base.profiles[1]!] },
      'a',
      []
    )
    expect(left.roles[0]!.primaryAgentId).toBe('b')
  })
  it('ignores project-scoped seats', () => {
    const scoped = [{ projectId: 'p', roleIds: ['dev'], responsibilities: '' }]
    expect(withSeatLeads(base, 'a', scoped).roles[0]!.primaryAgentId).toBeUndefined()
  })
})
