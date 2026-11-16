import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { room, member } from '../studio-tickets/studio-ticket.fixture'
import { StudioApprovalQueue } from './studio-approval-queue'
import { StudioApprovalPolicyOwner } from './studio-approval-policy-owner'
import { StudioDirectMessages } from './studio-direct-messages'
import { directMessagesFixture, dmBinding } from './studio-direct-messages.fixture'
import { afterEach, expect, it, vi } from 'vitest'
import { approvalPolicyOrganization } from './studio-approval-policy.fixture'
import { resolveApprovalRoute } from './studio-approval-policy'

function organizationFixture() {
  const organization = approvalPolicyOrganization()
  organization.organizationUnits.push(
    {
      id: 'department',
      name: 'Department',
      kind: 'department',
      parentId: 'group',
      leadRoleId: 'manager'
    },
    { id: 'other', name: 'Other', kind: 'department', parentId: 'group', leadRoleId: 'other-lead' }
  )
  organization.roles[0]!.organizationUnitId = 'department'
  organization.roles[1]!.organizationUnitId = 'department'
  organization.roles.push(
    {
      id: 'peer',
      name: 'Peer',
      responsibilities: '',
      organizationUnitId: 'department',
      managerRoleId: 'manager'
    },
    {
      id: 'other-lead',
      name: 'Other Lead',
      responsibilities: '',
      organizationUnitId: 'other',
      managerRoleId: 'chief'
    }
  )
  organization.agents.push(
    {
      agentId: 'peer-agent',
      displayName: 'Peer',
      system: 'grok',
      workspaceId: 'p',
      assignments: [{ projectId: 'p1', roleIds: ['peer'] }]
    },
    {
      agentId: 'other-agent',
      displayName: 'Other',
      system: 'hermes',
      workspaceId: 'o',
      assignments: [{ projectId: 'p1', roleIds: ['other-lead'] }]
    }
  )
  return organization
}
function fixture(target: string, mode: 'auto' | 'operator' = 'auto') {
  const organization = organizationFixture()
  return resolveApprovalRoute({
    organization,
    requesterId: 'alice',
    projectId: 'p1',
    kind: 'conversation',
    at: '2026-11-08T00:00:00Z',
    legacy: { mode: 'auto' },
    communicationParticipants: [target],
    policy: { schemaVersion: 1, global: { conversation: { mode } }, byRole: {} }
  })
}
it('automatically allows an over-limit conversation within the same department', () =>
  expect(fixture('peer-agent').mode).toBe('auto'))
it('automatically allows a reporting-line conversation', () =>
  expect(fixture('ceo').mode).toBe('auto'))
it('routes cross-department communication to the manager even under an auto rule', () =>
  expect(fixture('other-agent')).toMatchObject({ mode: 'superior', approverId: 'bob' }))
it('preserves an explicit operator policy for internal communications', () =>
  expect(fixture('bob', 'operator').mode).toBe('operator'))

const close: (() => void)[] = []
afterEach(() => close.splice(0).forEach((fn) => fn()))
function approvalsFixture() {
  const repository = new RoomV2Repository(':memory:')
  repository.createRoom(room('communication-room'))
  repository.putMember(member('communication-room', 'alice'))
  const organization = organizationFixture()
  const unit = organization.organizationUnits.find((item) => item.id === 'department')!
  Object.assign(unit, { roomId: 'communication-room', projectId: 'p1' })
  const forward = vi.fn(async () => undefined)
  const deliver = vi.fn(async () => undefined)
  const queue = new StudioApprovalQueue({
    repository,
    deliver,
    describeAgent: (id) => id,
    policy: new StudioApprovalPolicyOwner({
      repository,
      organization: () => organization,
      forwardToPrivate: forward
    })
  })
  close.push(() => repository.close())
  return { queue, deliver, forward }
}
it('defaults host-proven internal communication to auto and records it without waking another turn', () => {
  const f = approvalsFixture()
  const entry = f.queue.request(
    'alice',
    'communication-room',
    { category: 'conversation', title: '额度', detail: '原私信' },
    'internal-dm',
    ['peer-agent']
  )
  expect(f.queue.decision(entry.roomId, entry.attentionId)).toBe('approve')
  expect(f.queue.list()).toEqual([])
  expect(f.forward).not.toHaveBeenCalled()
  expect(f.deliver).not.toHaveBeenCalled()
})
it('continues the original over-limit DM after the automatic reporting-line decision', async () => {
  const f = approvalsFixture()
  const dm = directMessagesFixture(0)
  dm.service.close()
  const service = new StudioDirectMessages({
    store: dm.repository.directMessages,
    host: dm.host,
    approvals: f.queue,
    homeRoom: () => 'communication-room',
    limit: () => 0,
    subscribeApprovals: dm.host.subscribe
  })
  close.push(() => {
    service.close()
    dm.close()
  })
  const result = await service.send(
    {
      ...dm.caller,
      agentId: 'alice',
      binding: dmBinding('alice'),
      currentRoomId: 'communication-room'
    },
    'peer-agent',
    '协作'
  )
  await vi.waitFor(() => expect(dm.host.send).toHaveBeenCalledOnce())
  expect(dm.host.send.mock.calls[0]?.[0].managedAgentId).toBe('peer-agent')
  expect(dm.repository.directMessages.get(result.dmId)?.approval).toBeDefined()
  expect(f.queue.list()).toEqual([])
})
