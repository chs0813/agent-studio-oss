import { describe, expect, it } from 'vitest'
import type {
  ManagedAgentProfile,
  StudioDirectoryGovernance
} from '../../../shared/managed-agent-directory-types'
import { emptyDirectoryGovernance } from '../../../shared/managed-agent-directory-types'
import { withOneSeatPerAgent } from './studio-agent-seating'

const seat = (projectId: string | null, ...roleIds: string[]) => ({
  projectId,
  roleIds,
  responsibilities: ''
})

function directory(profiles: ManagedAgentProfile[], primary?: string): StudioDirectoryGovernance {
  return {
    ...emptyDirectoryGovernance(),
    organizationUnits: [
      { id: 'group', name: '组织', kind: 'group', parentId: null },
      { id: 'old', name: '工程开发部', kind: 'department', parentId: 'group' },
      { id: 'new', name: 'AI获客', kind: 'team', parentId: 'old' }
    ],
    roles: [
      {
        id: 'old-post',
        name: '执行',
        responsibilities: '',
        organizationUnitId: 'old',
        primaryAgentId: primary
      },
      { id: 'new-lead', name: '经理', responsibilities: '', organizationUnitId: 'new' },
      { id: 'new-staff', name: '员工', responsibilities: '', organizationUnitId: 'new' }
    ],
    profiles
  }
}

describe('one seating model', () => {
  it('drops a project-scoped seat in another unit once the Agent holds an ordinary seat', () => {
    const before = directory([
      {
        agentId: 'six',
        revision: 3,
        assignments: [seat('repo:x', 'old-post'), seat(null, 'new-lead')]
      }
    ])
    const next = withOneSeatPerAgent(before, before)
    expect(next.profiles[0]).toMatchObject({ revision: 4, assignments: [seat(null, 'new-lead')] })
  })

  it('folds a project-scoped seat in the same unit into an ordinary seat', () => {
    const before = directory([
      {
        agentId: 'lead',
        revision: 1,
        assignments: [seat('repo:x', 'new-lead'), seat(null, 'new-lead')]
      }
    ])
    expect(withOneSeatPerAgent(before, before).profiles[0]?.assignments).toEqual([
      seat(null, 'new-lead')
    ])
  })

  it('keeps the seat a write just gave and frees the old post with its main holder', () => {
    const previous = directory(
      [{ agentId: 'a', revision: 1, assignments: [seat(null, 'old-post')] }],
      'a'
    )
    const written = directory(
      [{ agentId: 'a', revision: 2, assignments: [seat(null, 'old-post', 'new-staff')] }],
      'a'
    )
    const next = withOneSeatPerAgent(written, previous)
    expect(next.profiles[0]?.assignments).toEqual([seat(null, 'new-staff')])
    expect(next.roles.find((role) => role.id === 'old-post')?.primaryAgentId).toBeNull()
  })

  it('leaves consistent data untouched and does not guess between two equal units', () => {
    const tidy = directory([{ agentId: 'a', revision: 1, assignments: [seat(null, 'new-staff')] }])
    expect(withOneSeatPerAgent(tidy, tidy)).toBe(tidy)
    const legacy = directory([
      { agentId: 'a', revision: 1, assignments: [seat(null, 'old-post', 'new-staff')] }
    ])
    expect(withOneSeatPerAgent(legacy, legacy)).toBe(legacy)
  })
})
