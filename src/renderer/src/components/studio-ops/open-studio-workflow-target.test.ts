// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { i18n } from '@/i18n/i18n'
import { bindTicket, runFixture } from '../workflow/workflow-ticket-test-fixtures'
import { openStudioActionTarget } from './open-studio-pending-action'
const run = runFixture('run')
const target = {
  kind: 'workflow_run' as const,
  ticketId: 'ticket',
  roomId: 'department',
  runId: 'run',
  nodeId: 'gate'
}
const getTicket = vi.fn(async () => bindTicket(run))
const getRun = vi.fn(async () => run)
const original = window.api
beforeEach(async () => {
  vi.clearAllMocks()
  await i18n.changeLanguage('en')
  useAppStore.getState().clearPendingWorkflowRunId()
  getTicket.mockResolvedValue(bindTicket(run))
  getRun.mockResolvedValue(run)
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { workflow: { getTicketV2: getTicket, get: getRun } }
  })
})
afterEach(() => Object.defineProperty(window, 'api', { configurable: true, value: original }))
it('opens only the bound original run and actual node without adopting a child session or treating a gate as attention', async () => {
  await openStudioActionTarget(target, 'Original run')
  expect(getTicket).toHaveBeenCalledExactlyOnceWith({ ticketId: 'ticket' })
  expect(getRun).toHaveBeenCalledExactlyOnceWith('run')
  expect(useAppStore.getState().pendingWorkflowRunId).toBe('run')
  expect(useAppStore.getState().pendingWorkflowNodeId).toBe('gate')
})
it('rejects changed binding and invented node targets before navigation', async () => {
  getTicket.mockResolvedValueOnce({
    ...bindTicket(run),
    execution: {
      mode: 'workflow',
      workflowId: 'method',
      definitionVersion: 4,
      workflowRunId: 'other',
      correlationId: 'ticket',
      executionPlanHash: run.executionPlanHash
    }
  })
  await expect(openStudioActionTarget(target, 'Run')).rejects.toThrow()
  expect(useAppStore.getState().pendingWorkflowRunId).toBeNull()
  await expect(
    openStudioActionTarget({ ...target, nodeId: 'invented-node' }, 'Run')
  ).rejects.toThrow()
  expect(useAppStore.getState().pendingWorkflowRunId).toBeNull()
})
it('preserves an unavailable original owner as an error without guessing a run', async () => {
  getTicket.mockRejectedValueOnce(new Error('original_owner_unavailable'))
  await expect(openStudioActionTarget(target, 'Run')).rejects.toThrow('original_owner_unavailable')
  expect(useAppStore.getState().pendingWorkflowRunId).toBeNull()
})
it('keeps exact automation read-authority host in the existing automation navigation', async () => {
  await openStudioActionTarget(
    { kind: 'automation', automationId: 'automation', runId: 'actual-run', hostId: 'local' },
    'Automation'
  )
  expect(useAppStore.getState().pendingAutomationRunNavigation).toEqual({
    automationId: 'automation',
    runId: 'actual-run',
    hostId: 'local'
  })
})
it('clears a previous focused node for an ordinary legacy run navigation', () => {
  useAppStore.getState().openWorkflowPage('run', 'gate')
  expect(useAppStore.getState().pendingWorkflowNodeId).toBe('gate')
  useAppStore.getState().openWorkflowPage('other')
  expect(useAppStore.getState().pendingWorkflowNodeId).toBeNull()
})

it('opens a fully bound original run without inventing a dispatch Room', async () => {
  getTicket.mockResolvedValueOnce({ ...bindTicket(run), dispatch: null })
  await openStudioActionTarget({ ...target, roomId: null }, 'Original run')
  expect(useAppStore.getState().pendingWorkflowRunId).toBe('run')
})
