import { describe, expect, it } from 'vitest'

import type { RoomV2Event } from '../../../../shared/room-v2-types'
import { RoomTimelineCache } from './room-timeline-cache'

const event = (roomId: string, sequence: number, body: string): RoomV2Event => ({
  schemaVersion: 2,
  id: `${roomId}-event-${sequence}`,
  roomId,
  idempotencyKey: `${roomId}-key-${sequence}`,
  type: 'message',
  actor: { kind: 'operator', id: 'studio:local-user' },
  correlationId: `${roomId}-correlation-${sequence}`,
  body,
  sequence,
  createdAt: '2026-08-29T12:00:00.000+08:00'
})

describe('RoomTimelineCache', () => {
  it('rejects late pages from an obsolete read generation instead of creating a cache gap', () => {
    const cache = new RoomTimelineCache()
    cache.merge('a', [event('a', 501, 'original')])
    const olderRead = cache.beginRead('a')
    const freshRead = cache.beginRead('a')
    cache.mergeRead('a', freshRead, [event('a', 1001, 'latest')], 'replace')
    cache.mergeRead('a', olderRead, [event('a', 401, 'stale')], 'prepend')
    expect(cache.events('a').map((entry) => entry.sequence)).toEqual([1001])
    expect(cache.nextRequest('a')).toMatchObject({ afterSequence: 1001 })
  })

  it('loads a Room once, then requests only events after its cached cursor', () => {
    const cache = new RoomTimelineCache()
    expect(cache.nextRequest('room-a')).toEqual({
      roomId: 'room-a',
      beforeSequence: Number.MAX_SAFE_INTEGER,
      limit: 100
    })
    cache.merge('room-a', [event('room-a', 1, 'one'), event('room-a', 2, 'two')])
    expect(cache.nextRequest('room-a')).toEqual({ roomId: 'room-a', afterSequence: 2, limit: 100 })
  })

  it('keeps per-Room history while switching and de-duplicates incremental replay', () => {
    const cache = new RoomTimelineCache()
    cache.merge('room-a', [event('room-a', 1, 'a-one')])
    cache.merge('room-b', [event('room-b', 1, 'b-one')])
    cache.merge('room-a', [event('room-a', 1, 'a-one'), event('room-a', 2, 'a-two')])

    expect(cache.events('room-a').map((entry) => entry.body)).toEqual(['a-one', 'a-two'])
    expect(cache.events('room-b').map((entry) => entry.body)).toEqual(['b-one'])
  })

  it('prepends older pages without clearing the current timeline', () => {
    const cache = new RoomTimelineCache()
    cache.merge('room-a', [event('room-a', 3, 'three'), event('room-a', 4, 'four')])
    expect(cache.olderRequest('room-a')).toEqual({
      roomId: 'room-a',
      beforeSequence: 3,
      limit: 100
    })
    cache.merge('room-a', [event('room-a', 1, 'one'), event('room-a', 2, 'two')])
    expect(cache.events('room-a').map((entry) => entry.sequence)).toEqual([1, 2, 3, 4])
  })

  it('bounds retained Rooms and reloads an evicted Room from SQLite', () => {
    const cache = new RoomTimelineCache(2, 3)
    cache.merge('a', [event('a', 1, 'a')])
    cache.merge('b', [event('b', 1, 'b')])
    cache.events('a')
    cache.merge('c', [event('c', 1, 'c')])
    expect(cache.has('a')).toBe(true)
    expect(cache.has('b')).toBe(false)
    expect(cache.nextRequest('b')).toMatchObject({ beforeSequence: Number.MAX_SAFE_INTEGER })
  })

  it('bounds a history window and requests the latest page after older navigation drops the tail', () => {
    const cache = new RoomTimelineCache(2, 3)
    cache.merge(
      'a',
      [4, 5, 6].map((n) => event('a', n, 'message'))
    )
    cache.merge(
      'a',
      [2, 3].map((n) => event('a', n, 'message')),
      'prepend'
    )
    expect(cache.events('a').map((e) => e.sequence)).toEqual([2, 3, 4])
    expect(cache.nextRequest('a')).toMatchObject({ beforeSequence: Number.MAX_SAFE_INTEGER })
    cache.merge(
      'a',
      [8, 9, 10].map((n) => event('a', n, 'message')),
      'replace'
    )
    expect(cache.events('a').map((e) => e.sequence)).toEqual([8, 9, 10])
    expect(cache.nextRequest('a')).toMatchObject({ afterSequence: 10 })
  })
})
