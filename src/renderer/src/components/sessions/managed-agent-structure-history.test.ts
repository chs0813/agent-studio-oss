import { describe, expect, it } from 'vitest'
import { emptyDirectoryGovernance } from '../../../../shared/managed-agent-directory-types'
import { structureRestoreWrite } from './managed-agent-structure-history'
describe('organization undo uses the current writer revision', () => {
  it('restores prior structure and explicitly clears newly created appointments', () => {
    const target = { ...emptyDirectoryGovernance(), projects: [] }
    const current = {
      ...target,
      revision: 1,
      roles: [...target.roles, { id: 'new', name: 'New', responsibilities: '' }],
      profiles: [
        {
          agentId: 'a',
          revision: 1,
          assignments: [{ projectId: null, roleIds: ['new'], responsibilities: '' }]
        }
      ]
    }
    expect(structureRestoreWrite(target, current)).toMatchObject({
      expectedRevision: 1,
      roles: target.roles,
      appointments: [{ roleId: 'new', projectId: null, agentIds: [] }]
    })
  })
})
