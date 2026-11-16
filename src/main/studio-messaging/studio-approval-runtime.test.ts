import { afterEach, expect, it, vi } from 'vitest'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { closeStudioApprovals, studioApprovalsFor } from './studio-approval-runtime'

const repositories: RoomV2Repository[] = []
afterEach(() => {
  for (const repository of repositories.splice(0)) {
    closeStudioApprovals(repository)
    repository.close()
  }
})

function repositoryFixture() {
  const repository = new RoomV2Repository(':memory:')
  repositories.push(repository)
  const at = new Date().toISOString()
  repository.createRoom({
    schemaVersion: 2,
    id: 'room',
    idempotencyKey: 'room',
    kind: 'group',
    title: 'Room',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'owner' },
    createdAt: at,
    updatedAt: at
  })
  repository.putMember({
    schemaVersion: 2,
    roomId: 'room',
    agentId: 'a',
    role: 'member',
    status: 'active',
    joinedAt: at
  })
  return repository
}

it('attaches delivery to the original queue without replacing pending approvals or continuations', () => {
  const repository = repositoryFixture()
  const original = studioApprovalsFor(repository)
  const continuations = original.permissionActions
  const entry = original.request('a', 'room', {
    category: 'publish',
    title: 'Publish',
    detail: 'Original request'
  })
  const deliver = vi.fn(async () => {})
  const composed = studioApprovalsFor(repository, { describeAgent: () => 'Agent', deliver })
  expect(composed).toBe(original)
  expect(composed.permissionActions).toBe(continuations)
  expect(composed.list()).toHaveLength(1)
  expect(
    composed.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'approve' })
  ).toBe('applied')
  expect(deliver).toHaveBeenCalledTimes(1)
  expect(composed.list()).toHaveLength(0)
})

it('isolates repositories and closes the original continuation broker once', () => {
  const first = repositoryFixture()
  const second = repositoryFixture()
  const queue = studioApprovalsFor(first)
  const other = studioApprovalsFor(second)
  expect(other).not.toBe(queue)
  expect(queue.permissionActions).toBeDefined()
  if (!queue.permissionActions) {
    throw new Error('missing continuation broker')
  }
  const close = vi.spyOn(queue.permissionActions, 'close')
  closeStudioApprovals(first)
  closeStudioApprovals(first)
  expect(close).toHaveBeenCalledTimes(1)
  expect(studioApprovalsFor(second)).toBe(other)
})
