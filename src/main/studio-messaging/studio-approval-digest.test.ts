import { afterEach, expect, it } from 'vitest'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { StudioApprovalDigest } from './studio-approval-digest'

const repositories: RoomV2Repository[] = []
afterEach(() => repositories.splice(0).forEach((repository) => repository.close()))

it('builds one deterministic digest at the configured local time from original decisions, with no narrative amount guessing', () => {
  const repository = new RoomV2Repository(':memory:')
  repositories.push(repository)
  let now = new Date(2026, 9, 31, 20, 59)
  const createdAt = new Date(2026, 9, 31, 20, 0).toISOString()
  repository.createRoom({
    schemaVersion: 2,
    id: 'room',
    idempotencyKey: 'room',
    kind: 'group',
    title: 'Team',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'owner' },
    createdAt,
    updatedAt: createdAt
  })
  repository.appendEvent({
    schemaVersion: 2,
    id: 'legacy-decision',
    idempotencyKey: 'legacy-decision',
    roomId: 'room',
    type: 'message',
    actor: { kind: 'operator', id: 'owner' },
    correlationId: 'request',
    sourceRef: { kind: 'approval', id: 'approve:studio-approval-one' },
    body: '约 200 元/月',
    createdAt
  })
  repository.appendEvent({
    schemaVersion: 2,
    id: 'ordinary-message',
    idempotencyKey: 'ordinary-message',
    roomId: 'room',
    type: 'message',
    actor: { kind: 'agent', id: 'alice' },
    correlationId: 'unrelated',
    body: '已自动批准 100 元',
    createdAt
  })
  const digest = new StudioApprovalDigest({
    repository,
    now: () => now,
    parameters: () => undefined
  })
  digest.reconcile()
  expect(repository.runtimeEvents.latest('approval', 'studio:approval-digest')).toBeNull()
  now = new Date(2026, 9, 31, 21, 0)
  digest.reconcile()
  const first = repository.runtimeEvents.latest('approval', 'studio:approval-digest')
  expect(first?.approvalDigest).toMatchObject({
    day: '2026-10-31',
    truncated: false,
    groups: [
      {
        kind: 'legacy',
        decidedBy: 'operator',
        decision: 'approve',
        count: 1,
        currency: null,
        amountMinor: null
      }
    ]
  })
  digest.reconcile()
  expect(repository.runtimeEvents.latest('approval', 'studio:approval-digest')?.id).toBe(first?.id)
  now = new Date(2026, 10, 1, 21, 0)
  digest.reconcile()
  const next = repository.runtimeEvents.latest('approval', 'studio:approval-digest')
  expect(next?.approvalDigest?.startAt).toBe(first?.approvalDigest?.endAt)
  expect(next?.approvalDigest?.groups).toEqual([])
})

it('respects disabled reporting without creating a new clock or report store', () => {
  const repository = new RoomV2Repository(':memory:')
  repositories.push(repository)
  const digest = new StudioApprovalDigest({
    repository,
    now: () => new Date(2026, 9, 31, 23, 0),
    parameters: () => ({ approvalDigestEnabled: false })
  })
  digest.reconcile()
  expect(repository.runtimeEvents.latest('approval', 'studio:approval-digest')).toBeNull()
})
