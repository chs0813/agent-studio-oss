import { expect, it } from 'vitest'
import type { StudioPendingActionCandidate } from '../../shared/studio-pending-actions'
import { StudioPendingActionProjection } from './studio-pending-action-projection'

const now = '2026-10-31T01:00:00.000Z'
const candidate = (
  id: string,
  priority: StudioPendingActionCandidate['priority']
): StudioPendingActionCandidate => ({
  id,
  priority,
  actor: 'Test Agent',
  location: 'Test Room',
  summary: 'Needs a decision',
  createdAt: null,
  target: { kind: 'room_attention', roomId: 'room', attentionId: id, action: 'inspect' }
})

it('orders permissions before blockers and approvals, emits only real deltas, and removes handled items', () => {
  const projection = new StudioPendingActionProjection(() => new Date(now))
  const inputs = [
    candidate('normal', 'approval'),
    candidate('blocked', 'blocking'),
    candidate('permission', 'permission')
  ]
  expect(projection.replace('rooms', inputs)?.upserted).toHaveLength(3)
  expect(projection.snapshot().items.map((item) => item.id)).toEqual([
    'rooms:permission',
    'rooms:blocked',
    'rooms:normal'
  ])
  expect(projection.replace('rooms', inputs)).toBeNull()
  expect(projection.replace('rooms', inputs.slice(1))?.removed).toEqual(['rooms:normal'])
  expect(projection.snapshot().revision).toBe(2)
  projection.replace('rooms', [
    { ...candidate('later', 'approval'), createdAt: '2026-10-31T02:00:00.000Z' },
    { ...candidate('earlier', 'approval'), createdAt: '2026-10-31T09:00:00.000+08:00' }
  ])
  expect(projection.snapshot().items.map((item) => item.id)).toEqual([
    'rooms:earlier',
    'rooms:later'
  ])
})

it('preserves unresolved requests on source loss, without changing first observation time or other sources', () => {
  let time = new Date(now)
  const projection = new StudioPendingActionProjection(() => time)
  projection.replace('rooms', [candidate('same-id', 'approval')])
  projection.replace('native', [candidate('same-id', 'permission')])
  time = new Date('2026-10-31T02:00:00.000Z')
  expect(projection.replace('native', null)).toMatchObject({
    upserted: [],
    removed: [],
    unavailableSources: ['native']
  })
  expect(projection.snapshot().items).toHaveLength(2)
  expect(projection.replace('native', [candidate('same-id', 'permission')])).toMatchObject({
    upserted: [],
    removed: [],
    unavailableSources: []
  })
  expect(projection.snapshot().items[0]).toMatchObject({ since: now, timeBasis: 'observed' })
  expect(projection.replace('native', [])?.removed).toEqual(['native:same-id'])
  expect(projection.snapshot().items.map((item) => item.source)).toEqual(['rooms'])
})
