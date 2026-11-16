// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n/i18n'
import type { StudioRuntimeEvent } from '../../../../shared/studio-runtime-events'
import { dashboardOperationsFixture } from './dashboard-operations.fixture'
import { RuntimeEventOperationLinks } from './RuntimeEventOperationLinks'
const open = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('./open-studio-pending-action', () => ({ openStudioActionTarget: open }))
const event: StudioRuntimeEvent = {
  id: 'event',
  at: '2026-11-02T00:00:00Z',
  kind: 'workflow',
  level: 'warn',
  objectId: 'run',
  agentId: 'managed',
  roomId: 'department',
  sessionId: 'raw-sid-is-not-a-route',
  ticketId: 'ticket',
  state: 'blocked',
  reason: 'source_blocked',
  operation: {
    kind: 'workflow_run',
    ticketId: 'ticket',
    roomId: 'department',
    runId: 'run',
    nodeId: 'gate'
  }
}
beforeEach(async () => {
  vi.clearAllMocks()
  await i18n.changeLanguage('en')
})
afterEach(cleanup)
it('keeps old ID-only events readable without guessing a workflow or session link', () => {
  render(
    <RuntimeEventOperationLinks
      event={{ ...event, operation: undefined }}
      workflows={dashboardOperationsFixture().workflows}
    />
  )
  expect(screen.queryByRole('button')).toBeNull()
})
it('requires current original binding proof and routes exactly the recorded operation reference', () => {
  const history = vi.fn()
  const view = render(
    <RuntimeEventOperationLinks event={event} workflows={[]} onOpenNodeHistory={history} />
  )
  expect(screen.queryByRole('button')).toBeNull()
  view.rerender(
    <RuntimeEventOperationLinks
      event={event}
      workflows={dashboardOperationsFixture().workflows}
      onOpenNodeHistory={history}
    />
  )
  fireEvent.click(screen.getByRole('button', { name: 'Open original event source' }))
  expect(open).toHaveBeenCalledWith(event.operation, 'source_blocked')
  fireEvent.click(screen.getByRole('button', { name: 'Read original session history' }))
  expect(history).toHaveBeenCalledExactlyOnceWith({
    ticketId: 'ticket',
    runId: 'run',
    nodeId: 'gate'
  })
})
