import { expect, it } from 'vitest'
import type {
  StudioPendingAction,
  StudioPendingActionTarget
} from '../../../../shared/studio-pending-actions'
import { splitPendingActions } from './studio-pending-split'

function action(id: string, target: StudioPendingActionTarget): StudioPendingAction {
  return {
    id,
    source: 'rooms',
    priority: 'blocking',
    actor: 'a',
    location: 'l',
    summary: 's',
    since: '2026-11-06T00:00:00Z',
    timeBasis: 'source',
    target
  }
}

it('keeps decisions apart from system faults, and a Room decision stays a decision', () => {
  const room = (category: 'delivery_failed' | 'held' | 'approval_required' | 'human_required') =>
    action(category, {
      kind: 'room_attention',
      roomId: 'r',
      attentionId: category,
      action: 'inspect',
      category
    })
  const { decisions, faults } = splitPendingActions([
    room('approval_required'),
    room('human_required'),
    room('delivery_failed'),
    room('held'),
    action('ticket', { kind: 'ticket', ticketId: 't', roomId: null }),
    action('automation', { kind: 'automation', automationId: 'a', hostId: 'local' })
  ])
  expect(decisions.map((item) => item.id)).toEqual([
    'approval_required',
    'human_required',
    'ticket'
  ])
  expect(faults.map((item) => item.id)).toEqual(['delivery_failed', 'held', 'automation'])
})
