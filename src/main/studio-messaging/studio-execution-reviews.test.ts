import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fixture as nativeFixture, NOW } from '../room-v2/room-v2-native-delivery.fixture'
import { RoomV2NativeConversations } from '../room-v2/room-v2-native-conversations'
import { RoomV2NativeRecovery } from '../room-v2/room-v2-native-recovery'
import { reconcileRoomNativeWakes } from '../room-v2/room-v2-restart-recovery'
import { StudioApprovalQueue } from './studio-approval-queue'
import { StudioApprovalPolicyOwner } from './studio-approval-policy-owner'
import { StudioExecutionReviews } from './studio-execution-reviews'
import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW))
})

const closes: (() => void)[] = []
afterEach(() => closes.splice(0).forEach((close) => close()))
async function fixture(mode?: 'superior' | 'operator' | 'auto' | 'forbidden') {
  const f = nativeFixture()
  vi.mocked(f.adapter.send).mockResolvedValue({ turnId: 'hermes-receipt:known' })
  const verify = vi.fn<NonNullable<NativeSessionAdapter['verifyDurableTurn']>>(async () => ({
    reply: 'Recovered OK'
  }))
  f.adapter.verifyDurableTurn = verify
  const conversations = new RoomV2NativeConversations(f.repository, {
    adapters: new Map([['hermes', f.adapter]]),
    resolveContext: f.resolveContext
  })
  const recovery = new RoomV2NativeRecovery(f.repository, f.kernel, conversations)
  await f.service.deliver(f.event)
  reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
  const original = f.repository.listAttentionItems('room-a')[0]
  if (!original) {
    throw new Error('missing original unknown attention')
  }
  const organization: StudioOrganizationSnapshot = {
    schemaVersion: 1,
    directoryRevision: 1,
    organizationUnits: [
      {
        id: 'dept',
        name: 'Dept',
        kind: 'department',
        parentId: null,
        roomId: 'room-a',
        leadRoleId: 'worker'
      }
    ],
    roles: [
      { id: 'worker', name: 'Worker', responsibilities: '', managerRoleId: 'boss' },
      { id: 'boss', name: 'Boss', responsibilities: '' }
    ],
    agents: ['agent-a', 'boss'].map((id) => ({
      agentId: id,
      system: 'hermes',
      displayName: id,
      workspaceId: 'fixture',
      assignments: [{ projectId: null, roleIds: [id === 'agent-a' ? 'worker' : 'boss'] }]
    })),
    ...(mode
      ? { approvalPolicy: { schemaVersion: 1, global: { unknown_result: { mode } }, byRole: {} } }
      : {})
  }
  const forward = vi.fn(async () => {})
  const deliver = vi.fn(async () => {})
  const approvals = new StudioApprovalQueue({
    repository: f.repository,
    describeAgent: (id) => id,
    deliver,
    policy: new StudioApprovalPolicyOwner({
      repository: f.repository,
      organization: () => organization,
      forwardToPrivate: forward
    })
  })
  const owner = {
    abandonNativeDelivery: (roomId: string, id: string) => recovery.abandon(roomId, id),
    nativeRecoveryReference: (roomId: string, id: string) => recovery.reference(roomId, id),
    reviewNativeRecovery: vi.fn((roomId: string, id: string) => recovery.review(roomId, id)),
    recoverNativeReply: vi.fn((roomId: string, id: string) => recovery.recover(roomId, id))
  }
  const bind = () => {
    const controller = new StudioExecutionReviews({ repository: f.repository, approvals, owner })
    closes.push(() => controller.close())
    return controller
  }
  const controller = bind()
  return {
    ...f,
    recovery,
    organization,
    original,
    approvals,
    owner,
    controller,
    bind,
    forward,
    deliver,
    verify
  }
}

it.each([undefined, 'superior', 'operator', 'auto', 'forbidden'] as const)(
  'recovers through the original owner without generating an execution-review approval (%s)',
  async (mode) => {
    const f = await fixture(mode)
    f.controller.start()
    await vi.waitFor(() =>
      expect(f.repository.getAttentionItem('room-a', f.original.id)?.status).toBe('resolved')
    )
    expect(f.owner.recoverNativeReply).toHaveBeenCalledWith('room-a', f.original.id)
    expect(f.approvals.list()).toEqual([])
    expect(f.forward).not.toHaveBeenCalled()
    expect(f.adapter.send).toHaveBeenCalledTimes(1)
  }
)
it('keeps an unsupported original result pending at the responsible manager without unlocking the session', async () => {
  const f = await fixture('superior')
  delete f.adapter.verifyDurableTurn
  f.controller.start()
  await vi.waitFor(() => expect(f.owner.recoverNativeReply).toHaveBeenCalled())
  await vi.waitFor(() => expect(f.approvals.list()).toHaveLength(1))
  expect(f.approvals.list()[0]?.body).toContain('放弃无法核实')
  expect(f.forward).toHaveBeenCalledOnce()
  expect(f.repository.getAttentionItem('room-a', f.original.id)?.status).toBe('open')
  expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('stale')
})
it('does not commit a recovery after the original conversation binding changes during its proof read', async () => {
  const f = await fixture('superior')
  f.verify.mockImplementation(async () => {
    f.repository.conversations.retire('room-a', 'agent-a')
    return { reply: 'must not publish' }
  })
  f.controller.start()
  await vi.waitFor(() => expect(f.owner.recoverNativeReply).toHaveBeenCalled())
  expect(f.repository.getAttentionItem('room-a', f.original.id)?.status).toBe('open')
  expect(f.approvals.list()).toEqual([])
})
