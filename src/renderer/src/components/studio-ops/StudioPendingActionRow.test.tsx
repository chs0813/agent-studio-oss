// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { StudioPendingAction } from '../../../../shared/studio-pending-actions'
import { StudioPendingActionRow } from './StudioPendingActionRow'

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), info: vi.fn(), error: vi.fn() }))
vi.mock('./use-studio-pending-actions', () => ({ refreshStudioPendingActions: mocks.refresh }))
vi.mock('sonner', () => ({ toast: { info: mocks.info, error: mocks.error } }))
vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
vi.mock('@/i18n/studio-ticket-copy', () => ({ ticketCopy: (key: string) => key }))
vi.mock('../rooms/room-relative-time', () => ({ formatRoomRecency: () => '5m' }))

const original = window.api
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  Object.defineProperty(window, 'api', { configurable: true, value: original })
})
const item: StudioPendingAction = {
  id: 'rooms:approval',
  source: 'rooms',
  priority: 'blocking',
  actor: 'Lead',
  location: 'Room',
  summary: 'Deploy?',
  since: '2026-10-31T00:00:00Z',
  timeBasis: 'source',
  target: {
    kind: 'room_attention',
    roomId: 'room',
    attentionId: 'approval',
    action: 'studio_approval'
  }
}
function show(action = item, onOpen = vi.fn()) {
  render(
    <StudioPendingActionRow
      item={action}
      now={Date.parse(action.since) + 3600000}
      overdueMs={900000}
      onOpen={onOpen}
    />
  )
}

it('uses the original approval owner and reports a concurrent decision', async () => {
  const decideApproval = vi.fn().mockResolvedValue('already_handled')
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { roomV2: { decideApproval } }
  })
  show()
  fireEvent.click(screen.getByText('批准'))
  await waitFor(() => expect(mocks.info).toHaveBeenCalledWith('已被处理'))
  expect(decideApproval).toHaveBeenCalledWith({
    roomId: 'room',
    attentionId: 'approval',
    decision: 'approve'
  })
  expect(mocks.refresh).toHaveBeenCalledOnce()
  expect(screen.getByText(/等待较久/)).toBeTruthy()
})

it('rejects mention grants through their owner, without invoking the approval channel', async () => {
  const decideMentionGrant = vi.fn().mockResolvedValue('applied')
  const decideApproval = vi.fn()
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { roomV2: { decideMentionGrant, decideApproval } }
  })
  show({
    ...item,
    target: {
      kind: 'room_attention',
      roomId: 'room',
      attentionId: 'grant',
      action: 'mention_grant'
    }
  })
  fireEvent.click(screen.getByText('拒绝'))
  await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce())
  expect(decideMentionGrant).toHaveBeenCalledWith({
    roomId: 'room',
    attentionId: 'grant',
    decision: 'dismiss'
  })
  expect(decideApproval).not.toHaveBeenCalled()
})

it('navigates hire tickets instead of inventing an operator approval', async () => {
  const onOpen = vi.fn().mockResolvedValue(undefined)
  const ticket: StudioPendingAction = {
    ...item,
    target: { kind: 'ticket', roomId: 'room', ticketId: 'hire' }
  }
  show(ticket, onOpen)
  expect(screen.queryByText('批准')).toBeNull()
  fireEvent.click(screen.getByText('去处理'))
  await waitFor(() => expect(onOpen).toHaveBeenCalledWith(ticket))
})

it('retains the exact native request binding and option', async () => {
  const respondApproval = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { nativeChat: { respondApproval } }
  })
  const binding = { agent: 'hermes', sessionId: 'original', agentInstanceId: 'profile' } as const
  show({
    ...item,
    target: {
      kind: 'native_approval',
      request: {
        binding,
        approval: {
          id: 'request',
          title: 'Bash',
          options: [{ id: 'once', label: 'Allow once' }]
        }
      }
    }
  })
  fireEvent.click(screen.getByText('Allow once'))
  await waitFor(() => expect(respondApproval).toHaveBeenCalledWith(binding, 'request', 'once'))
  expect(mocks.refresh).toHaveBeenCalledOnce()
})

it('offers recovery and resend in place for unproven and undelivered Room items', async () => {
  const listUndelivered = vi.fn().mockResolvedValue([
    {
      attentionId: 'undelivered',
      eventId: 'event',
      sequence: 7,
      agentId: 'agent',
      body: '原消息',
      reason: 'room_native_binding_inactive',
      failedAt: '2026-10-31T00:00:00Z'
    }
  ])
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { roomV2: { listUndelivered } }
  })
  const target = { kind: 'room_attention', roomId: 'room', action: 'inspect' } as const
  show({ ...item, target: { ...target, attentionId: 'recovery', category: 'human_required' } })
  expect(screen.getByText('取消这一轮（停止后继续）')).toBeTruthy()
  expect(screen.getByText('在群里查看')).toBeTruthy()
  cleanup()
  show({ ...item, target: { ...target, attentionId: 'undelivered', category: 'delivery_failed' } })
  expect(await screen.findByText('重新发送')).toBeTruthy()
  expect(listUndelivered).toHaveBeenCalledWith({ roomId: 'room' })
})

it('accepts an escalated ticket in place and refreshes the inbox', async () => {
  const reviewTicket = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(window, 'api', { configurable: true, value: { roomV2: { reviewTicket } } })
  const { container } = render(
    <StudioPendingActionRow
      item={{ ...item, target: { kind: 'ticket', ticketId: 't1', roomId: 'r', reviewable: true } }}
      now={Date.parse(item.since)}
      overdueMs={900000}
      onOpen={vi.fn()}
    />
  )
  const accept = container.querySelector('[data-ticket-accept]')
  expect(accept).not.toBeNull()
  fireEvent.click(accept!)
  await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce())
  expect(reviewTicket).toHaveBeenCalledWith({ ticketId: 't1', verdict: 'accept' })
})

it('offers no review on a ticket that only needs a look', () => {
  const { container } = render(
    <StudioPendingActionRow
      item={{ ...item, target: { kind: 'ticket', ticketId: 't1', roomId: 'r' } }}
      now={Date.parse(item.since)}
      overdueMs={900000}
      onOpen={vi.fn()}
    />
  )
  expect(container.querySelector('[data-ticket-accept]')).toBeNull()
})
