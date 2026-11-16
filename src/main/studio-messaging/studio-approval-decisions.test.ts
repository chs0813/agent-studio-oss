import { expect, it, vi } from 'vitest'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { StudioApprovalQueue } from './studio-approval-queue'

it('keeps approval open when its durable decision fails, and publishes only one successful answer', () => {
  const repository = new RoomV2Repository(':memory:')
  const now = new Date().toISOString()
  repository.createRoom({
    schemaVersion: 2,
    id: 'room',
    idempotencyKey: 'room',
    kind: 'group',
    title: 'room',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'owner' },
    createdAt: now,
    updatedAt: now
  })
  repository.putMember({
    schemaVersion: 2,
    roomId: 'room',
    agentId: 'a',
    role: 'member',
    status: 'active',
    joinedAt: now
  })
  const deliver = vi.fn(async () => {})
  const queue = new StudioApprovalQueue({ repository, describeAgent: (id) => id, deliver })
  try {
    const entry = queue.request('a', 'room', {
      category: 'spend',
      title: '费用',
      detail: '等待用户明确批准'
    })
    const input = { roomId: 'room', attentionId: entry.attentionId, decision: 'approve' }
    expect(() =>
      queue.execute('studio_decide_approval', input, { agentId: 'a', roomId: 'room' })
    ).toThrow('studio_discussion_reviewer_denied')
    const append = vi.spyOn(repository, 'appendEvent').mockImplementationOnce(() => {
      throw new Error('write_failed')
    })
    expect(() => queue.decide(input)).toThrow('write_failed')
    expect(queue.list()).toHaveLength(1)
    expect(deliver).not.toHaveBeenCalled()
    append.mockRestore()
    expect(queue.decide(input)).toBe('applied')
    expect(queue.decide({ ...input, decision: 'decline' })).toBe('already_handled')
    expect(queue.decision('room', entry.attentionId)).toBe('approve')
    expect(queue.list()).toHaveLength(0)
    expect(deliver).toHaveBeenCalledOnce()
  } finally {
    repository.close()
  }
})
