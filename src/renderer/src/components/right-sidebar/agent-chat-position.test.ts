import { describe, expect, it } from 'vitest'
import { emptyDirectoryGovernance } from '../../../../shared/managed-agent-directory-types'
import { agentChatPositions } from './agent-chat-position'

describe('agent chat positions', () => {
  it('lists every post the Agent holds with its unit, lead first', () => {
    const snapshot = {
      ...emptyDirectoryGovernance(),
      projects: [],
      organizationUnits: [
        { id: 'eng', name: 'Engineering', kind: 'department' as const, parentId: null }
      ],
      roles: [
        { id: 'boss', name: 'Dispatch', responsibilities: '' },
        {
          id: 'dev',
          name: 'Developer',
          responsibilities: '',
          organizationUnitId: 'eng',
          managerRoleId: 'boss'
        },
        { id: 'rev', name: 'Reviewer', responsibilities: '', primaryAgentId: 'a' }
      ],
      profiles: [
        {
          agentId: 'a',
          revision: 1,
          assignments: [{ projectId: 'p', roleIds: ['dev'], responsibilities: '' }]
        }
      ]
    }
    expect(agentChatPositions(snapshot, 'a')).toEqual([
      { roleId: 'rev', name: 'Reviewer', unit: null, lead: true, reportsTo: null },
      { roleId: 'dev', name: 'Developer', unit: 'Engineering', lead: false, reportsTo: 'Dispatch' }
    ])
    expect(agentChatPositions(snapshot, 'other')).toEqual([])
    expect(agentChatPositions(null, 'a')).toEqual([])
  })
})
