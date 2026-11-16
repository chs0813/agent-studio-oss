// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RoomV2Snapshot } from '../../../../shared/room-v2-api-types'
import {
  ROOM_WORKING_REFRESH_MS,
  useRoomWorkingSnapshotRefresh
} from './use-room-working-snapshot-refresh'

function snapshot(state: 'working' | 'done'): RoomV2Snapshot {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the hook reads only room.id and memberActivity.
  return {
    room: { id: 'room-a' },
    memberActivity: [{ agentId: 'a', state, since: '2026-10-24T00:00:00.000Z' }]
  } as unknown as RoomV2Snapshot
}

const getRoom = vi.fn()
beforeEach(() => {
  vi.useFakeTimers()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only roomV2.getRoom is used.
  ;(window as unknown as { api: unknown }).api = { roomV2: { getRoom } }
})
afterEach(() => {
  vi.useRealTimers()
  getRoom.mockReset()
})

it('re-reads the snapshot while a member works, and not once nobody does', async () => {
  const done = snapshot('done')
  getRoom.mockResolvedValue(done)
  const apply = vi.fn()
  const isCurrent = () => true
  const { rerender } = renderHook(
    ({ value }) => useRoomWorkingSnapshotRefresh('room-a', value, isCurrent, apply),
    { initialProps: { value: snapshot('working') } }
  )
  await vi.advanceTimersByTimeAsync(ROOM_WORKING_REFRESH_MS)
  expect(getRoom).toHaveBeenCalledWith({ roomId: 'room-a' })
  expect(apply).toHaveBeenCalledWith(done)
  rerender({ value: done })
  getRoom.mockClear()
  await vi.advanceTimersByTimeAsync(ROOM_WORKING_REFRESH_MS * 3)
  expect(getRoom).not.toHaveBeenCalled()
})
