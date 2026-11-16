import { describe, expect, it } from 'vitest'
import { profileDirectoryDefinition } from './managed-agent-profile-ui-acceptance.mjs'
import { readOrganizationState } from './organization-editing-ui-state.mjs'

const before = {
  revision: 1,
  profiles: [{ agentId: 'a', assignments: [] }],
  roles: [],
  projects: [],
  organizationViews: [],
  codexReadOnlyAtCreation: true,
  access: { observedAt: 'before', agents: [] }
}
describe('profile UI durable comparisons', () => {
  it('ignores fresh runtime observations without changing the input', () => {
    const after = { ...before, access: { observedAt: 'after', agents: [] } }
    expect(profileDirectoryDefinition(after)).toEqual(profileDirectoryDefinition(before))
    expect(before.access.observedAt).toBe('before')
  })
  it.each([
    'revision',
    'profiles',
    'roles',
    'projects',
    'organizationViews',
    'codexReadOnlyAtCreation'
  ])('still detects a changed %s', (key) => {
    const after = { ...before, [key]: 'changed' }
    expect(profileDirectoryDefinition(after)).not.toEqual(profileDirectoryDefinition(before))
  })

  it('compares organization definitions without ignoring Agent instances', async () => {
    const agents = [{ id: 'a', codexSandboxMode: 'read-only' }]
    const read = (snapshot, instances = agents) =>
      readOrganizationState({ evaluate: async () => ({ snapshot, agents: instances }) })
    const original = await read(before)
    const refreshed = await read({ ...before, access: { observedAt: 'after', agents: [] } })
    expect(refreshed).toEqual(original)
    expect(await read(before, [{ id: 'a' }])).not.toEqual(original)
    expect(await read({ ...before, organizationViews: [{ projectId: 'changed' }] })).not.toEqual(
      original
    )
    expect(before.access.observedAt).toBe('before')
  })
})
