// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ROOM_LIST_REFRESH_DEBOUNCE_MS, useRoomListRefresh } from './use-room-list-refresh'

let emit: (roomId: string) => void = () => undefined
const unsubscribe = vi.fn()
const subscribeRoomList = vi.fn((listener: (roomId: string) => void) => {
  emit = listener
  return unsubscribe
})

beforeEach(() => {
  vi.useFakeTimers()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only roomV2.subscribeRoomList is used.
  ;(window as unknown as { api: unknown }).api = { roomV2: { subscribeRoomList } }
})
afterEach(() => {
  vi.useRealTimers()
  subscribeRoomList.mockClear()
  unsubscribe.mockReset()
})

it('reloads the list once per burst of changes in other Rooms', async () => {
  const reload = vi.fn(async () => [])
  const { unmount } = renderHook(() =>
    useRoomListRefresh(true, (roomId) => roomId === 'open', reload)
  )
  emit('open')
  await vi.advanceTimersByTimeAsync(ROOM_LIST_REFRESH_DEBOUNCE_MS)
  expect(reload).not.toHaveBeenCalled()
  emit('new-room')
  emit('new-room')
  emit('other')
  await vi.advanceTimersByTimeAsync(ROOM_LIST_REFRESH_DEBOUNCE_MS)
  expect(reload).toHaveBeenCalledTimes(1)
  unmount()
  expect(unsubscribe).toHaveBeenCalledTimes(1)
})

it('does not subscribe while disabled', () => {
  renderHook(() =>
    useRoomListRefresh(
      false,
      () => false,
      async () => []
    )
  )
  expect(subscribeRoomList).not.toHaveBeenCalled()
})
