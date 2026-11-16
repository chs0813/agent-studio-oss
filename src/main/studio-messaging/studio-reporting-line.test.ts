import { afterEach, expect, it, vi } from 'vitest'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { StudioApprovalPolicyOwner } from './studio-approval-policy-owner'
import { approvalPolicyOrganization } from './studio-approval-policy.fixture'
const opened: RoomV2Repository[] = []
afterEach(() => opened.splice(0).forEach((repository) => repository.close()))
function fixture() {
  const repository = new RoomV2Repository(':memory:')
  opened.push(repository)
  const snapshot = approvalPolicyOrganization()
  const owner = new StudioApprovalPolicyOwner({
    repository,
    organization: () => snapshot,
    forwardToPrivate: vi.fn(async () => undefined)
  })
  return {
    snapshot,
    prepare: (agentId: string, recoverySuperseded = false) =>
      owner.prepare({
        category: 'human_required',
        recoverySuperseded,
        agentId,
        roomId: 'room',
        resourceProjectId: 'p1',
        requestId: 'original-recovery'
      })
  }
}
it.each([
  ['alice', 'bob'],
  ['bob', 'ceo'],
  ['ceo', null]
] as const)('routes %s recovery to %s through WP16 by default', (requester, superior) => {
  const f = fixture()
  expect(f.prepare(requester).route).toMatchObject({
    mode: superior ? 'superior' : 'operator',
    approverId: superior
  })
})
it('continues upward when the manager post is vacant', () => {
  const f = fixture()
  f.snapshot.agents = f.snapshot.agents.filter((agent) => agent.agentId !== 'bob')
  expect(f.prepare('alice').route).toMatchObject({ mode: 'superior', approverId: 'ceo' })
})
it('does not automatically resolve a recovery without proof of later activity', () => {
  const f = fixture()
  f.snapshot.approvalPolicy = { schemaVersion: 1, global: { human_required: { mode: 'auto' } } }
  expect(f.prepare('alice').route).toMatchObject({ mode: 'superior', approverId: 'bob' })
})

it('allows verified supersession only when the configured rule permits automatic handling', () => {
  const f = fixture()
  f.snapshot.approvalPolicy = { schemaVersion: 1, global: { human_required: { mode: 'auto' } } }
  expect(f.prepare('alice', true).route.mode).toBe('auto')
  f.snapshot.approvalPolicy.global.human_required = { mode: 'operator' }
  expect(f.prepare('alice', true).route.mode).toBe('operator')
})
