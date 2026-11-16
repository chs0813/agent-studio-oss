import { describe, expect, it } from 'vitest'
import { emptyDirectoryGovernance } from '../../../../shared/managed-agent-directory-types'
import { canRebaseStructureAfterCreation } from './managed-agent-structure-draft'
const base = { ...emptyDirectoryGovernance(), projects: [] }
describe('native creation within an organization edit', () => {
  it('accepts only its own new identity profile change', () => {
    expect(
      canRebaseStructureAfterCreation(
        base,
        { ...base, revision: 1, profiles: [{ agentId: 'new', revision: 1, assignments: [] }] },
        'new'
      )
    ).toBe(true)
    expect(canRebaseStructureAfterCreation(base, base, 'new')).toBe(true)
  })
  it('cannot mistake another editor change for its own creation revision', () => {
    expect(
      canRebaseStructureAfterCreation(
        base,
        { ...base, revision: 1, roles: [{ ...base.roles[0], name: 'Changed' }] },
        'new'
      )
    ).toBe(false)
    expect(
      canRebaseStructureAfterCreation(
        base,
        { ...base, revision: 1, profiles: [{ agentId: 'other', revision: 1, assignments: [] }] },
        'new'
      )
    ).toBe(false)
    expect(canRebaseStructureAfterCreation(base, { ...base, revision: 2 }, 'new')).toBe(false)
    expect(canRebaseStructureAfterCreation({ ...base, revision: 1 }, base, 'new')).toBe(false)
  })
})
