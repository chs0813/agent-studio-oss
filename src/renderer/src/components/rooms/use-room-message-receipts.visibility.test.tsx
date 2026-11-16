// @vitest-environment happy-dom
import { cleanup, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { RoomV2Event } from '../../../../shared/room-v2-types'
import { useRoomMessageReceipts } from './use-room-message-receipts'
import { RoomMessageReceipts } from './RoomMessageReceipts'

vi.mock('@/i18n/i18n', () => ({
  translate: (_key: string, text: string, values?: Record<string, string>) =>
    text.replace('{{names}}', values?.names ?? '')
}))
const original = window.api
afterEach(() => {
  cleanup()
  Object.defineProperty(window, 'api', { configurable: true, value: original })
})
const message = (id: string): RoomV2Event => ({
  schemaVersion: 2,
  id,
  idempotencyKey: id,
  roomId: 'room',
  type: 'message',
  actor: { kind: 'agent', id: 'a' },
  body: '@Gamma 已完成',
  correlationId: id,
  sequence: 1,
  createdAt: '2026-11-07T00:00:00Z'
})

it('shows actual recipients under an agent reply even when it has no planned mention targets', async () => {
  const list = vi.fn(async () => ({ reply: [{ agentId: 'b', state: 'received' as const }] }))
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { roomV2: { listMessageReceipts: list } }
  })
  const events = [message('reply')]
  const { result } = renderHook(() => useRoomMessageReceipts(events))
  await waitFor(() => expect(result.current.reply).toEqual([{ agentId: 'b', state: 'received' }]))
  render(
    <RoomMessageReceipts
      receipts={result.current.reply}
      agentById={
        new Map([
          ['b', { displayName: 'Beta' }],
          ['c', { displayName: 'Gamma' }]
        ])
      }
    />
  )
  expect(screen.getByText(/Beta/)).toBeTruthy()
  expect(screen.queryByText(/Gamma/)).toBeNull()
})
it('loads receipts for all visible messages in bounded requests instead of dropping older messages', async () => {
  const list = vi.fn(async ({ eventIds }: { eventIds: string[] }) =>
    Object.fromEntries(eventIds.map((id) => [id, [{ agentId: 'b', state: 'received' as const }]]))
  )
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { roomV2: { listMessageReceipts: list } }
  })
  const events = Array.from({ length: 51 }, (_, i) => message(`reply-${i}`))
  const { result } = renderHook(() => useRoomMessageReceipts(events))
  await waitFor(() => expect(Object.keys(result.current)).toHaveLength(51))
  expect(list.mock.calls.every(([input]) => input.eventIds.length <= 50)).toBe(true)
  expect(result.current['reply-0']).toEqual([{ agentId: 'b', state: 'received' }])
})
it('keeps an automatic answer receipt under the answer and groups only its outgoing requests', async () => {
  const exchange = {
    requestId: 'question',
    grantId: 'grant',
    grantVersion: 'v1',
    requesterId: 'a',
    requesterEpoch: 1,
    responderId: 'b',
    responderEpoch: 1
  }
  const list = vi.fn(async () => ({
    response: [{ agentId: 'a', state: 'received' as const }],
    request: [{ agentId: 'b', state: 'received' as const }]
  }))
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { roomV2: { listMessageReceipts: list } }
  })
  const events: RoomV2Event[] = [
    message('reply'),
    {
      ...message('response'),
      causationId: 'question',
      agentExchange: { ...exchange, phase: 'response' }
    },
    {
      ...message('request'),
      causationId: 'reply',
      agentExchange: { ...exchange, phase: 'request' }
    }
  ]
  const { result } = renderHook(() => useRoomMessageReceipts(events))
  await waitFor(() =>
    expect(result.current.response).toEqual([{ agentId: 'a', state: 'received' }])
  )
  expect(result.current.reply).toEqual([{ agentId: 'b', state: 'received' }])
  expect(result.current.question).toBeUndefined()
})
