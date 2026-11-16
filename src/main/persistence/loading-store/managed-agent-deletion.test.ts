import { describe, expect, it } from 'vitest'
import type { ManagedAgentInstance } from '../../../shared/managed-agent-types'
import type { StudioDirectoryGovernance } from '../../../shared/managed-agent-directory-types'
import { prepareManagedAgentDeletion } from './managed-agent-deletion'

function agent(id: string, disabled?: boolean): ManagedAgentInstance {
  return {
    id,
    system: 'claude',
    displayName: id,
    workspaceId: 'workspace',
    workspacePath: null,
    createdAt: '',
    lastOpenedAt: null,
    tabId: null,
    ...(disabled === undefined ? {} : { disabled })
  }
}

function directory(): StudioDirectoryGovernance {
  return {
    schemaVersion: 1,
    revision: 4,
    roles: [
      { id: 'post', name: 'Post', responsibilities: 'x', primaryAgentId: 'gone' },
      { id: 'solo', name: 'Solo', responsibilities: 'x', primaryAgentId: 'gone' }
    ],
    profiles: [
      {
        agentId: 'gone',
        revision: 1,
        assignments: [{ projectId: null, roleIds: ['post', 'solo'], responsibilities: '' }]
      },
      {
        agentId: 'stays',
        revision: 1,
        assignments: [{ projectId: null, roleIds: ['post'], responsibilities: '' }]
      }
    ],
    organizationViews: [
      {
        projectId: null,
        positions: [
          { agentId: 'gone', x: 1, y: 1 },
          { agentId: 'stays', x: 2, y: 2 }
        ],
        relations: [
          {
            id: 'a',
            kind: 'reports-to',
            sourceAgentId: 'gone',
            targetAgentId: 'stays',
            active: true
          },
          {
            id: 'b',
            kind: 'reports-to',
            sourceAgentId: 'stays',
            targetAgentId: 'gone',
            active: false
          },
          {
            id: 'c',
            kind: 'collaborates-with',
            sourceAgentId: 'stays',
            targetAgentId: 'other',
            active: true
          }
        ]
      }
    ]
  }
}

describe('deleting a managed Agent', () => {
  it('removes the profile, hands posts over, frees its seat and drops its lines', () => {
    const { directory: next, instances } = prepareManagedAgentDeletion('gone', directory(), [
      agent('gone', true),
      agent('stays')
    ])
    expect(instances.map((entry) => entry.id)).toEqual(['stays'])
    expect(next.revision).toBe(5)
    expect(next.profiles.map((profile) => profile.agentId)).toEqual(['stays'])
    expect(next.roles.find((role) => role.id === 'post')?.primaryAgentId).toBe('stays')
    expect(next.roles.find((role) => role.id === 'solo')?.primaryAgentId).toBeNull()
    const view = next.organizationViews?.[0]
    expect(view?.positions).toEqual([
      { agentId: null, x: 1, y: 1 },
      { agentId: 'stays', x: 2, y: 2 }
    ])
    expect(view?.relations.map((relation) => relation.id)).toEqual(['c'])
  })

  it('refuses an Agent that is still enabled, and one that does not exist', () => {
    expect(() =>
      prepareManagedAgentDeletion('gone', directory(), [agent('gone'), agent('stays')])
    ).toThrow('managed_agent_delete_requires_disabled')
    expect(() => prepareManagedAgentDeletion('gone', directory(), [agent('gone', false)])).toThrow(
      'managed_agent_delete_requires_disabled'
    )
    expect(() => prepareManagedAgentDeletion('nobody', directory(), [agent('gone', true)])).toThrow(
      'managed_agent_instance_not_found'
    )
  })
})
