// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useRoomV2Mutations } from './use-room-v2-mutations'

afterEach(cleanup)

it('attempts every recipient even when one delivery fails', async () => {
  const event = { roomId: 'room-a', targetAgentIds: ['a', 'b'], body: 'Hello' }
  const appendMessage = vi.fn().mockResolvedValue(event)
  const deliverMessage = vi.fn(async (_event: unknown, target: string) => {
    if (target === 'a') {
      throw new Error('agent_a_unavailable')
    }
    return { state: 'accepted' }
  })
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { roomV2: { appendMessage, deliverMessage } }
  })
  const { result } = renderHook(() =>
    useRoomV2Mutations({
      selectedRoomIdRef: { current: 'room-a' },
      loadRoom: vi.fn(),
      reloadOverviews: vi.fn(),
      runMutation: (_scope, _payload, operation) => operation('same-retry-key')
    })
  )
  await act(async () => {
    await expect(result.current.appendMessage('Hello', ['b', 'a', 'b'])).rejects.toThrow(
      'agent_a_unavailable'
    )
  })
  expect(appendMessage).toHaveBeenCalledExactlyOnceWith({
    roomId: 'room-a',
    body: 'Hello',
    targetAgentIds: ['a', 'b'],
    idempotencyKey: 'same-retry-key'
  })
  expect(deliverMessage).toHaveBeenCalledWith(event, 'a')
  expect(deliverMessage).toHaveBeenCalledWith(event, 'b')
})

it('delivers a persisted addressed message even when refreshing the Room list fails', async () => {
  const event = { roomId: 'room-a', subjectAgentId: 'agent-a', body: 'Hello' }
  const appendMessage = vi.fn().mockResolvedValue(event)
  const deliverMessage = vi.fn().mockResolvedValue({ state: 'accepted' })
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { roomV2: { appendMessage, deliverMessage } }
  })
  const deps: Parameters<typeof useRoomV2Mutations>[0] = {
    selectedRoomIdRef: { current: 'room-a' },
    loadRoom: vi.fn().mockResolvedValue(undefined),
    reloadOverviews: vi.fn().mockRejectedValue(new Error('room_list_unavailable')),
    runMutation: (_scope, payload, operation) => operation(payload.idempotencyKey ?? 'test-key')
  }
  const { result } = renderHook(() => useRoomV2Mutations(deps))
  await act(async () => {
    await expect(result.current.appendMessage('Hello', 'agent-a')).rejects.toThrow(
      'room_list_unavailable'
    )
  })
  expect(appendMessage).toHaveBeenCalledOnce()
  expect(deliverMessage).toHaveBeenCalledExactlyOnceWith(event)
})
