import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, expect, it, vi } from 'vitest'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import {
  NativeChatMessageQueueStore,
  nativeChatQueueScopeKey
} from '../native-chat/native-chat-message-queue-store'
import { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { StudioApprovalQueue } from './studio-approval-queue'
import { StudioApprovalPolicyOwner } from './studio-approval-policy-owner'
import { StudioNativeQueueReviewSource } from './studio-native-queue-review-source'
import { StudioExecutionReviews } from './studio-execution-reviews'
import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'
import { room, member } from '../studio-tickets/studio-ticket.fixture'

const closes: (() => void)[] = []
afterEach(() =>
  closes
    .splice(0)
    .toReversed()
    .forEach((close) => close())
)
function fixture(mode?: 'superior' | 'operator', typedByPerson = false) {
  const directory = mkdtempSync(join(tmpdir(), 'studio-native-review-'))
  closes.push(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'queue.sqlite')
  const item: NativeChatQueueItem = {
    hostKey: 'local',
    id: 'original-item',
    idempotencyKey: 'original-request',
    binding: {
      agent: 'codex',
      managedAgentId: 'worker',
      sessionId: 'original-session',
      cwd: '/original-worktree'
    },
    status: 'working',
    // An Agent's private request: nobody watches this chat, so an unverifiable turn needs a card.
    ...(typedByPerson
      ? {}
      : {
          origin: {
            kind: 'agent_direct' as const,
            fromAgentId: 'lead',
            fromName: 'Lead',
            dmId: 'dm-original',
            direction: 'request' as const
          }
        }),
    text: 'Private original instruction must not be duplicated',
    turnId: 'original-turn',
    createdAt: '2026-10-31T00:00:00Z',
    updatedAt: '2026-10-31T00:00:00Z'
  }
  const seed = new NativeChatMessageQueueStore(path)
  seed.insert(nativeChatQueueScopeKey(item), item)
  seed.close()
  const verify = vi.fn<NonNullable<NativeSessionAdapter['verifyDurableTurn']>>(async () => ({
    reply: 'Verified original reply'
  }))
  const send = vi.fn(async () => ({ turnId: 'unexpected-new-turn' }))
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.codexAppServer,
    supportsSendGuard: true,
    supportsTurnStartReceipt: true,
    resume: vi.fn(),
    send,
    abort: vi.fn(async () => undefined),
    close: vi.fn(),
    onEvent: () => () => {},
    verifyDurableTurn: verify
  }
  const queue = new NativeChatMessageQueue({
    databasePath: path,
    adapters: new Map([['codex', adapter]])
  })
  closes.push(() => queue.close())
  const repository = new RoomV2Repository(':memory:')
  closes.push(() => repository.close())
  for (const id of ['home', 'other-home']) {
    repository.createRoom(room(id))
    repository.putMember(member(id, 'worker'))
  }
  let homeRoom = 'home'
  let projectId = 'project'
  const organization: StudioOrganizationSnapshot = {
    schemaVersion: 1,
    directoryRevision: 1,
    organizationUnits: [
      {
        id: 'dept',
        name: 'Department',
        kind: 'department',
        parentId: null,
        roomId: 'home',
        projectId: 'project'
      }
    ],
    roles: [
      { id: 'worker', name: 'Worker', responsibilities: '', managerRoleId: 'boss' },
      { id: 'boss', name: 'Boss', responsibilities: '' }
    ],
    agents: ['worker', 'boss'].map((id) => ({
      agentId: id,
      system: 'codex',
      displayName: id,
      workspaceId: 'folder',
      assignments: [{ projectId: 'project', roleIds: [id] }]
    })),
    ...(mode
      ? { approvalPolicy: { schemaVersion: 1, global: { unknown_result: { mode } }, byRole: {} } }
      : {})
  }
  const forward = vi.fn(async () => {})
  const deliver = vi.fn(async () => {})
  const approvals = new StudioApprovalQueue({
    repository,
    describeAgent: (id) => id,
    deliver,
    policy: new StudioApprovalPolicyOwner({
      repository,
      organization: () => organization,
      forwardToPrivate: forward
    })
  })
  const source = new StudioNativeQueueReviewSource({
    queue,
    repository,
    homeRoom: () => homeRoom,
    projectFor: () => projectId
  })
  const owner = {
    abandonNativeDelivery: async () => {
      throw new Error('not a Room native execution')
    },
    nativeRecoveryReference: () => {
      throw new Error('not a Room native execution')
    },
    reviewNativeRecovery: async () => {
      throw new Error('not a Room native execution')
    },
    recoverNativeReply: async () => {
      throw new Error('not a Room native execution')
    }
  }
  const controller = new StudioExecutionReviews({
    repository,
    approvals,
    owner,
    privateSource: source
  })
  closes.push(() => controller.close())
  return {
    queue,
    repository,
    approvals,
    controller,
    source,
    verify,
    send,
    forward,
    deliver,
    item,
    moveHome: () => {
      homeRoom = 'other-home'
    },
    moveProject: () => {
      projectId = 'other-project'
    }
  }
}

it.each([undefined, 'superior'] as const)(
  'automatically reconciles the original private queue row without an approval (%s)',
  async (mode) => {
    const f = fixture(mode)
    f.controller.start()
    await vi.waitFor(() =>
      expect(f.queue.findManagedRequest('worker', f.item.idempotencyKey)?.status).toBe('completed')
    )
    expect(f.approvals.list()).toEqual([])
    expect(f.send).not.toHaveBeenCalled()
    expect(f.forward).not.toHaveBeenCalled()
  }
)
it('routes a failed original reader to the responsible manager without sending', async () => {
  const f = fixture('superior')
  f.verify.mockRejectedValue(new Error('original receipt unavailable'))
  f.controller.start()
  await vi.waitFor(() => expect(f.approvals.list()).toHaveLength(1))
  expect(f.approvals.list()[0]?.body).toContain('放弃无法核实')
  expect(f.send).not.toHaveBeenCalled()
})
it('leaves a message the person typed to its own bubble, without an approval card', async () => {
  const f = fixture('superior', true)
  f.verify.mockRejectedValue(new Error('original receipt unavailable'))
  f.controller.start()
  await vi.waitFor(() =>
    expect(f.queue.findManagedRequest('worker', f.item.idempotencyKey)?.status).toBe('unknown')
  )
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(f.approvals.list()).toEqual([])
  expect(f.send).not.toHaveBeenCalled()
})
it('does not block approval owners when the private queue is unavailable', () => {
  const f = fixture('superior')
  f.queue.close()
  expect(() => f.controller.start()).not.toThrow()
  expect(f.approvals.list()).toEqual([])
})
it('lets the current manager abandon an unverifiable private turn through the same WP16 decision', async () => {
  const f = fixture('superior')
  f.verify.mockRejectedValue(new Error('original receipt unavailable'))
  f.controller.start()
  await vi.waitFor(() => expect(f.approvals.list()).toHaveLength(1))
  const entry = f.approvals.list()[0]!
  expect(f.approvals.canDecide(entry.roomId, entry.attentionId, 'boss')).toBe(true)
  f.approvals.decide(
    {
      roomId: entry.roomId,
      attentionId: entry.attentionId,
      decision: 'approve',
      note: '放弃无法核实的原结果'
    },
    'boss'
  )
  await vi.waitFor(() =>
    expect(f.queue.findManagedRequest('worker', f.item.idempotencyKey)?.status).toBe('interrupted')
  )
  expect(
    f.queue.findManagedRequest('worker', f.item.idempotencyKey)?.recoveryResolution?.actor.id
  ).toBe('boss')
  expect(f.send).not.toHaveBeenCalled()
})

it('keeps a legacy private read-only approval separate from its new manager recovery decision', async () => {
  const f = fixture('superior')
  f.verify.mockRejectedValue(new Error('original receipt unavailable'))
  await f.queue.reconcileManagedRequest('worker', f.item.idempotencyKey, { itemId: f.item.id })
  const reference = f.source.pending()[0]!
  const legacy = f.approvals.requestExecutionReview({
    ...reference,
    reviewedAt: new Date().toISOString(),
    review: {
      provider: reference.provider,
      outcome: 'unsupported',
      executionState: 'unverifiable',
      replyPreview: null
    }
  })
  f.controller.close()
  const { studioApprovalDecisionId } = await import('./studio-approval-attention')
  const legacySource = f.repository.getEventById(
    legacy.roomId,
    f.repository.getAttentionItem(legacy.roomId, legacy.attentionId)!.source.id
  )!
  const decisionId = studioApprovalDecisionId(legacy.attentionId)
  f.repository.appendEvent({
    schemaVersion: 2,
    id: decisionId,
    idempotencyKey: decisionId,
    roomId: legacy.roomId,
    type: 'message',
    actor: { kind: 'operator', id: 'operator' },
    causationId: legacySource.id,
    correlationId: legacy.attentionId,
    approvalRecord: { ...legacySource.approvalRecord!, decision: 'approve', decidedBy: 'operator' },
    body: '只核对原记录，不重发',
    createdAt: new Date().toISOString()
  })
  const original = f.repository.getAttentionItem(legacy.roomId, legacy.attentionId)!
  f.repository.putAttentionItem({ ...original, status: 'open' })
  const owner = new StudioExecutionReviews({
    repository: f.repository,
    approvals: f.approvals,
    privateSource: f.source,
    owner: {
      abandonNativeDelivery: async () => {
        throw new Error('not Room')
      },
      nativeRecoveryReference: () => {
        throw new Error('not Room')
      },
      reviewNativeRecovery: async () => {
        throw new Error('not Room')
      },
      recoverNativeReply: async () => {
        throw new Error('not Room')
      }
    }
  })
  closes.push(() => owner.close())
  owner.start()
  await vi.waitFor(() =>
    expect(f.approvals.list().filter((item) => item.body.includes('放弃无法核实'))).toHaveLength(1)
  )
  const entry = f.approvals.list().find((item) => item.body.includes('放弃无法核实'))!
  expect(f.repository.getAttentionItem(original.roomId, original.id)?.recoveryRequestId).toBe(
    f.repository.getAttentionItem(entry.roomId, entry.attentionId)?.source.id
  )
  expect(f.queue.findManagedRequest('worker', f.item.idempotencyKey)?.status).toBe('unknown')
  f.approvals.decide(
    { roomId: entry.roomId, attentionId: entry.attentionId, decision: 'approve' },
    'boss'
  )
  await vi.waitFor(() =>
    expect(f.queue.findManagedRequest('worker', f.item.idempotencyKey)?.status).toBe('interrupted')
  )
  expect(f.send).not.toHaveBeenCalled()
})
