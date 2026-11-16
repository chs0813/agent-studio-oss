// @vitest-environment happy-dom
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import { usePendingRoomFocus, setPendingRoomFocus } from '../studio-ops/studio-pending-room-focus'
import { WorkflowLegacyHistoryPanel } from './WorkflowLegacyHistoryPanel'
import { bindTicket, runFixture } from './workflow-ticket-test-fixtures'

beforeEach(async () => {
  await i18n.changeLanguage('en')
  setPendingRoomFocus(null)
  useAppStore.getState().clearPendingWorkflowRunId()
})
afterEach(cleanup)
it('routes ticket-bound approval to the exact original Room and never exposes raw timeline decisions', async () => {
  const run = runFixture('run')
  const approve = vi.fn()
  const reject = vi.fn()
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      workflow: {
        list: async () => [run],
        listV2: async () => [],
        getTicketV2: async () => bindTicket(run),
        approve,
        reject
      },
      managedAgents: { list: async () => [] },
      taskBus: { list: async () => ({ enabled: true, dispatchEnabled: true, tasks: [] }) }
    }
  })
  render(<WorkflowLegacyHistoryPanel presentation="timeline" />)
  const focus = renderHook(usePendingRoomFocus)
  await waitFor(() =>
    expect(
      screen.getAllByRole('button', { name: 'Open original approval queue' }).length
    ).toBeGreaterThan(0)
  )
  expect(screen.queryByRole('button', { name: /^Approve$/ })).toBeNull()
  expect(screen.queryByRole('button', { name: /^Reject$/ })).toBeNull()
  fireEvent.click(screen.getAllByRole('button', { name: 'Open original approval queue' })[0])
  expect(focus.result.current).toEqual({
    target: { kind: 'room', roomId: 'department' },
    events: []
  })
  expect(useAppStore.getState().activeProjectExtension).toBe('rooms')
  expect(approve).not.toHaveBeenCalled()
  expect(reject).not.toHaveBeenCalled()
})
