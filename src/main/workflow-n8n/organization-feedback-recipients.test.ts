import { describe, expect, it } from 'vitest'
import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'
import { resolveStudioTicketFeedbackRecipients } from '../studio-tickets/studio-ticket-feedback-recipients'

function directory(): StudioOrganizationSnapshot {
  return {
    schemaVersion: 1,
    directoryRevision: 4,
    organizationUnits: [],
    roles: [
      { id: 'writer', name: 'Writer', responsibilities: '', managerRoleId: 'lead' },
      { id: 'lead', name: 'Lead', responsibilities: '', primaryAgentId: 'boss' },
      { id: 'support', name: 'Support', responsibilities: '' }
    ],
    agents: ['boss', 'backup', 'support'].map((agentId) => ({
      agentId,
      displayName: agentId,
      system: 'codex',
      workspaceId: 'workspace',
      assignments: [{ projectId: 'project', roleIds: [agentId === 'support' ? 'support' : 'lead'] }]
    }))
  }
}

describe('current organization feedback recipients', () => {
  it('resolves only the current supervisor without additional copies', () => {
    const snapshot = directory()
    const rule = {
      includeSupervisor: true,
      targets: [{ roleId: 'support', agentId: 'old-support' }]
    }
    expect(resolveStudioTicketFeedbackRecipients(snapshot, 'project', 'writer', rule)).toEqual([
      { roleId: 'lead', agentId: 'boss' }
    ])
    snapshot.roles[1]!.primaryAgentId = 'backup'
    expect(
      resolveStudioTicketFeedbackRecipients(snapshot, 'project', 'writer', rule)[0]?.agentId
    ).toBe('backup')
  })
  it('records a missing supervisor or ambiguous role without silently choosing someone', () => {
    const snapshot = directory()
    snapshot.roles[0]!.managerRoleId = null
    expect(
      resolveStudioTicketFeedbackRecipients(snapshot, 'project', 'writer', {
        includeSupervisor: true,
        targets: []
      })
    ).toEqual([{ roleId: 'operator', agentId: null, operator: true }])
    snapshot.roles[0]!.managerRoleId = 'lead'
    snapshot.roles[1]!.primaryAgentId = null
    expect(
      resolveStudioTicketFeedbackRecipients(snapshot, 'project', 'writer', {
        includeSupervisor: true,
        targets: []
      })
    ).toEqual([{ roleId: 'operator', agentId: null, operator: true }])
  })

  describe('supervisor without a configured manager post', () => {
    const tree = (): StudioOrganizationSnapshot => ({
      schemaVersion: 1,
      directoryRevision: 1,
      organizationUnits: [
        { id: 'root', name: '组织', kind: 'group', parentId: null, leadRoleId: 'chief' },
        { id: 'dev', name: '开发部', kind: 'department', parentId: 'root', leadRoleId: 'dev-lead' }
      ],
      roles: [
        { id: 'chief', name: '总管', responsibilities: '', organizationUnitId: 'root' },
        { id: 'dev-lead', name: '经理', responsibilities: '', organizationUnitId: 'dev' },
        { id: 'dev-eng', name: '工程', responsibilities: '', organizationUnitId: 'dev' }
      ],
      agents: [
        {
          agentId: 'ceo',
          displayName: 'ceo',
          system: 'claude',
          workspaceId: 'w',
          assignments: [{ projectId: null, roleIds: ['chief'] }]
        },
        {
          agentId: 'mgr',
          displayName: 'mgr',
          system: 'claude',
          workspaceId: 'w',
          assignments: [{ projectId: null, roleIds: ['dev-lead'] }]
        }
      ]
    })
    const rule = { includeSupervisor: true, targets: [] }

    it('sends a unit lead to the parent unit lead', () => {
      expect(resolveStudioTicketFeedbackRecipients(tree(), null, 'dev-lead', rule)).toEqual([
        { roleId: 'chief', agentId: 'ceo' }
      ])
    })

    it('sends a member to its unit lead', () => {
      expect(resolveStudioTicketFeedbackRecipients(tree(), null, 'dev-eng', rule)).toEqual([
        { roleId: 'dev-lead', agentId: 'mgr' }
      ])
    })

    it('routes a missing reporting chain to the operator without choosing an unrelated agent', () => {
      const snapshot = tree()
      snapshot.organizationUnits = snapshot.organizationUnits.map((unit) =>
        unit.id === 'dev' || unit.id === 'root' ? { ...unit, leadRoleId: null } : unit
      )
      const missing = [{ roleId: 'operator', agentId: null, operator: true }]
      // A plain post in a department without a lead does not jump to the 总管.
      expect(resolveStudioTicketFeedbackRecipients(snapshot, null, 'dev-eng', rule)).toEqual(
        missing
      )
      // With no reachable post the operator is the explicit final recipient.
      snapshot.roles.push({
        id: 'staff',
        name: 'Staff',
        responsibilities: '',
        organizationUnitId: 'root'
      })
      expect(resolveStudioTicketFeedbackRecipients(snapshot, null, 'staff', rule)).toEqual([
        { roleId: 'operator', agentId: null, operator: true }
      ])
    })

    it('treats the top post as answering to the user instead of an unconfigured supervisor', () => {
      expect(resolveStudioTicketFeedbackRecipients(tree(), null, 'chief', rule)).toEqual([
        { roleId: 'operator', agentId: null, operator: true }
      ])
    })
  })
})
