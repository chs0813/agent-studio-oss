// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useRoomMutation } from './use-room-mutation'

afterEach(cleanup)

it('ends an uncertain member intent when a later operation supersedes that membership', async () => {
  const { result } = renderHook(() => useRoomMutation())
  const remove = { roomId: 'a', agentId: 'x', present: false, idempotencyKey: 'remove-1' }
  const lost = vi.fn(async () => {
    throw new Error('lost_ack')
  })
  await act(async () => {
    await expect(result.current.runMutation('member', remove, lost)).rejects.toThrow('lost_ack')
  })
  const retry = vi.fn(async () => {
    throw new Error('lost_ack')
  })
  await act(async () => {
    await expect(
      result.current.runMutation('member', { ...remove, idempotencyKey: 'retry' }, retry)
    ).rejects.toThrow('lost_ack')
  })
  expect(retry).toHaveBeenCalledWith('remove-1')
  await act(async () => {
    await result.current.runMutation(
      'member',
      { ...remove, present: true, idempotencyKey: 'add' },
      async () => undefined
    )
  })
  const nextRemove = vi.fn(async () => undefined)
  await act(async () => {
    await result.current.runMutation(
      'member',
      { ...remove, idempotencyKey: 'remove-2' },
      nextRemove
    )
  })
  expect(nextRemove).toHaveBeenCalledWith('remove-2')
})
