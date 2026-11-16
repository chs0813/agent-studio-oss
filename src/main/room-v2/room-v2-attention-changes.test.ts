import { expect, it, vi } from 'vitest'
import { RoomV2Repository } from './room-v2-repository'

it('publishes committed attention changes without letting a subscriber corrupt the owner', () => {
  const repository = new RoomV2Repository(':memory:')
  const now = new Date().toISOString()
  repository.createRoom({
    schemaVersion: 2,
    id: 'room',
    idempotencyKey: 'room',
    kind: 'group',
    title: 'Test',
    goal: 'Verify pending actions',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'operator' },
    createdAt: now,
    updatedAt: now
  })
  const observed: string[] = []
  const unsubscribe = repository.attentionChanges.subscribe((item) => {
    expect(repository.listAttentionItems('room')[0]?.status).toBe(item.status)
    observed.push(item.status)
    item.status = 'resolved'
  })
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  repository.attentionChanges.subscribe(() => {
    throw new Error('subscriber unavailable')
  })
  try {
    const item = repository.putAttentionItem({
      schemaVersion: 2,
      id: 'attention',
      roomId: 'room',
      source: { kind: 'event', id: 'event' },
      category: 'approval_required',
      status: 'open',
      createdAt: now,
      updatedAt: now
    })
    expect(item.status).toBe('open')
    repository.putAttentionItem({ ...item, status: 'resolved' })
    expect(repository.listAttentionItems('room', 'open')).toEqual([])
    expect(repository.listAttentionItems('room', 'resolved')).toHaveLength(1)
    expect(observed).toEqual(['open', 'resolved'])
    expect(log).toHaveBeenCalledTimes(2)
    unsubscribe()
    repository.putAttentionItem(item)
    expect(observed).toEqual(['open', 'resolved'])
    expect(() => repository.putAttentionItem({ ...item, roomId: 'missing' })).toThrow()
    expect(log).toHaveBeenCalledTimes(3)
  } finally {
    repository.close()
    log.mockRestore()
  }
})
