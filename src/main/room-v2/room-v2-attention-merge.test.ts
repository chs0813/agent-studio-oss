import { describe, expect, it } from 'vitest'

import type { RoomV2AttentionItem } from '../../shared/room-v2-types'
import { mergeRoomAttentionItems } from './room-v2-attention-merge'

function item(id: string, status: 'open' | 'resolved' = 'open'): RoomV2AttentionItem {
  return {
    schemaVersion: 2,
    id,
    roomId: 'room-a',
    source: { kind: 'event', id: `event-${id}` },
    category: 'delivery_failed',
    status,
    createdAt: '2026-09-20T10:00:00.000Z',
    updatedAt: '2026-09-20T10:00:00.000Z'
  }
}

describe('mergeRoomAttentionItems', () => {
  it('returns the durable rows untouched when nothing is projected', () => {
    const durable = [item('a'), item('b', 'resolved')]

    expect(mergeRoomAttentionItems(durable, [])).toEqual(durable)
  })

  it('adds a projected item the room has no row for', () => {
    const durable = [item('a')]
    const projected: RoomV2AttentionItem[] = [
      {
        ...item('attention-workflow-run-1'),
        source: { kind: 'workflow', id: 'run-1' },
        category: 'approval_required'
      }
    ]

    expect(mergeRoomAttentionItems(durable, projected)).toEqual([...durable, ...projected])
  })

  it('lets a durable row win, so a decision taken in the room is not undone by a re-projection', () => {
    // Why this is the case that matters: the projection is recomputed from the authority on every
    // read, so it will keep reporting a parked gate. If the projected row won, someone who
    // resolved the attention here would see it resurrect on the next read.
    const resolved = { ...item('attention-workflow-run-1'), status: 'resolved' as const }
    const projected: RoomV2AttentionItem[] = [
      {
        ...item('attention-workflow-run-1'),
        source: { kind: 'workflow', id: 'run-1' },
        category: 'approval_required'
      }
    ]

    expect(mergeRoomAttentionItems([resolved], projected)).toEqual([resolved])
  })

  it('keeps one row per id, so a run parked across two reads does not duplicate', () => {
    const projected: RoomV2AttentionItem[] = [
      {
        ...item('attention-workflow-run-1'),
        source: { kind: 'workflow', id: 'run-1' },
        category: 'approval_required'
      }
    ]

    expect(mergeRoomAttentionItems([], projected)).toHaveLength(1)
    expect(mergeRoomAttentionItems(mergeRoomAttentionItems([], projected), projected)).toHaveLength(
      1
    )
  })
})
