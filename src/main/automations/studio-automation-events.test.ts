import { expect, it, vi } from 'vitest'
import { deliverAutomationEvent, subscribeTicketAutomationEvents } from './studio-automation-events'
import { matchesStudioAutomationEvent } from '../../shared/studio-automation'
import { studioAutomationFixture, monday8, hour } from './studio-automation-actions.fixture'

it('matches source/label boundaries and persists replay identity without conflating same-time events', async () => {
  const f = studioAutomationFixture()
  f.state.automations[0] = {
    ...f.state.automations[0]!,
    action: {
      type: 'open_ticket',
      target: { kind: 'department', unitId: 'bd' },
      title: 'Work',
      goal: 'Goal',
      acceptance: 'Original results'
    },
    trigger: { type: 'external_issue', sourceId: 'github:repo', event: 'labeled', label: 'ready' }
  }
  const deps = {
    actions: f.actions,
    runs: f.runs,
    dispatch: vi.fn(),
    store: {
      listAutomations: () => f.state.automations,
      listAutomationRuns: (id?: string) =>
        f.state.automationRuns.filter((run) => !id || run.automationId === id),
      assertAutomationOwnerFence: () => f.state.automations[0]!,
      automationOwnerPrecondition: () => null
    }
  }
  const event = {
    type: 'external_issue' as const,
    sourceId: 'github:repo',
    event: 'labeled',
    labels: ['ready'],
    eventId: 'delivery-a',
    occurredAt: monday8 + 2 * hour
  }
  expect(
    await deliverAutomationEvent({ ...deps, event: { ...event, sourceId: 'github:other' } })
  ).toEqual([])
  expect(await deliverAutomationEvent({ ...deps, event: { ...event, labels: ['other'] } })).toEqual(
    []
  )
  const first = await deliverAutomationEvent({ ...deps, event })
  expect(await deliverAutomationEvent({ ...deps, event })).toEqual(first)
  await deliverAutomationEvent({ ...deps, event: { ...event, eventId: 'delivery-b' } })
  expect(f.state.automationRuns).toHaveLength(2)
  expect(new Set(f.tickets.map((ticket) => ticket.ticketId)).size).toBe(2)
  expect(f.state.automationRuns.map((run) => run.trigger)).toEqual(['event', 'event'])
  expect(deps.dispatch).not.toHaveBeenCalled()
})

it('subscribes to real status changes while treating retained ticket state as a baseline', async () => {
  const f = studioAutomationFixture()
  await f.tick(monday8 + 2 * hour)
  const listeners = new Set<() => void>()
  const deliver = vi.fn(async () => {})
  const unsubscribe = subscribeTicketAutomationEvents(
    {
      list: () => f.tickets,
      subscribe: (listener) => {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      }
    },
    deliver
  )
  expect(deliver).not.toHaveBeenCalled()
  f.tickets[0] = { ...f.tickets[0]!, status: 'accepted' }
  listeners.forEach((listener) => listener())
  listeners.forEach((listener) => listener())
  expect(deliver).toHaveBeenCalledOnce()
  expect(deliver).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'ticket', event: 'accepted', ticketId: f.tickets[0]!.ticketId })
  )
  unsubscribe()
  expect(listeners.size).toBe(0)
})

it('keeps webhook keys scoped to the configured trigger', () => {
  expect(
    matchesStudioAutomationEvent(
      { type: 'webhook', key: 'scout' },
      { type: 'webhook', key: 'other', eventId: 'one', occurredAt: 0 }
    )
  ).toBe(false)
})
