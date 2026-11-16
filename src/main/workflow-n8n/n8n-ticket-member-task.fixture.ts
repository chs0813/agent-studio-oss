import { reviewTaskFixture } from './n8n-review-task.fixture'
import { ticketDeadlineFixture } from '../studio-tickets/studio-ticket-deadlines.fixture'
import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'
export function ticketMemberTaskFixture(options: Parameters<typeof reviewTaskFixture>[0] = {}) {
  let organization: StudioOrganizationSnapshot
  const f = reviewTaskFixture({ ...options, organization: () => organization })
  organization = {
    schemaVersion: 1,
    directoryRevision: 1,
    organizationUnits: [
      {
        id: 'dev',
        name: '开发部',
        kind: 'department',
        parentId: null,
        leadRoleId: 'lead',
        roomId: f.room.id
      }
    ],
    roles: [
      { id: 'lead', name: '负责人', responsibilities: '', organizationUnitId: 'dev' },
      { id: 'reviewer', name: '初审', responsibilities: '', organizationUnitId: 'dev' },
      { id: 'engineer', name: '执行', responsibilities: '', organizationUnitId: 'dev' }
    ],
    agents: f.agents.map((agent) => ({
      agentId: agent.id,
      displayName: agent.displayName,
      system: agent.system,
      workspaceId: agent.workspaceId,
      assignments: [
        {
          projectId: null,
          roleIds: [
            agent.id === 'coordinator' ? 'lead' : agent.id === 'executor' ? 'engineer' : 'reviewer'
          ]
        }
      ]
    }))
  }
  const ticketFixture = ticketDeadlineFixture()
  const original = ticketFixture.read()
  ticketFixture.close()
  f.kernel.tickets.create({
    ...original,
    ticketId: 'member-ticket',
    projectId: null,
    dispatch: { ...original.dispatch!, roomId: f.room.id, leadAgentId: 'coordinator' }
  })
  const { grantId: _grant, grantVersion: _version, ...source } = f.call.authorization
  const host = {
    authorization: { ...source, roomId: f.room.id },
    assertCurrent: f.call.assertCurrent
  }
  const request = {
    ticketId: 'member-ticket',
    executorRoleId: 'engineer',
    title: '派工',
    prompt: '完成修复',
    reviewCriteria: '附测试',
    maxRework: 1,
    idempotencyKey: 'member-key'
  }
  return { ...f, host, taskInput: request }
}
