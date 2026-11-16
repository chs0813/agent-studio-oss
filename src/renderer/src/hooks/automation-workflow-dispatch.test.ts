// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { handleWorkflowAutomationDispatch } from './automation-workflow-dispatch'
import { getAutomationWorkflowRunId } from '../../../shared/automation-workflow-run'
import {
  retainedAutomation as automation,
  retainedRun as run,
  retainedWorkflowRun
} from './automation-workflow-dispatch.fixture'

afterEach(() => {
  vi.useRealTimers()
  Reflect.deleteProperty(window, 'api')
  vi.restoreAllMocks()
})
function host() {
  const record = retainedWorkflowRun()
  const runV2 = vi.fn()
  const get = vi.fn<typeof window.api.workflow.get>(async () => record)
  Object.defineProperty(window, 'api', { configurable: true, value: { workflow: { runV2, get } } })
  const markDispatchResult = vi.fn(async () => undefined)
  return { record, runV2, get, markDispatchResult }
}
const request = { automation, run, dispatchToken: 'retained-event' }

describe('retained Workflow automation events are read-only', () => {
  it('refuses a fresh old-engine event without sending a workflow request', async () => {
    const f = host()
    await handleWorkflowAutomationDispatch({
      ...request,
      run: { ...run, status: 'pending', workflowRunId: null },
      ...f
    })
    expect(f.runV2).not.toHaveBeenCalled()
    expect(f.get).not.toHaveBeenCalled()
    expect(f.markDispatchResult).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'skipped_unavailable',
        error: 'workflow_automation_n8n_migration_required'
      })
    )
  })
  it('recovers an accepted but unlinked old run by its original stable identity', async () => {
    const f = host()
    f.record.workflowRunId = getAutomationWorkflowRunId(automation.id, run.id)
    f.record.status = 'completed'
    await handleWorkflowAutomationDispatch({
      ...request,
      run: { ...run, workflowRunId: null },
      ...f
    })
    expect(f.runV2).not.toHaveBeenCalled()
    expect(f.get).toHaveBeenCalledWith(f.record.workflowRunId)
    expect(f.markDispatchResult).toHaveBeenLastCalledWith(
      expect.objectContaining({
        status: 'completed',
        workflowRunId: f.record.workflowRunId
      })
    )
  })
  it.each(['missing', 'disconnected', 'wrong correlation'])(
    'does not replay an unlinked intent when the original record is %s',
    async (reason) => {
      const f = host()
      f.record.workflowRunId = getAutomationWorkflowRunId(automation.id, run.id)
      if (reason === 'missing') {
        f.get.mockResolvedValue(null)
      } else if (reason === 'disconnected') {
        f.get.mockRejectedValue(new Error('offline'))
      } else {
        f.record.correlationId = 'another-intent'
      }
      await handleWorkflowAutomationDispatch({
        ...request,
        run: { ...run, workflowRunId: null },
        ...f
      })
      expect(f.runV2).not.toHaveBeenCalled()
      if (reason === 'missing') {
        expect(f.markDispatchResult).toHaveBeenCalledWith(
          expect.objectContaining({
            status: 'skipped_unavailable',
            workflowRunId: null,
            error: 'workflow_automation_n8n_migration_required'
          })
        )
      } else {
        expect(f.markDispatchResult).not.toHaveBeenCalled()
      }
    }
  )
  it.each(['completed', 'failed', 'blocked', 'cancelled'] as const)(
    'reads the original %s outcome without starting or replaying it',
    async (status) => {
      const f = host()
      f.record.status = status
      await handleWorkflowAutomationDispatch({ ...request, ...f })
      expect(f.runV2).not.toHaveBeenCalled()
      expect(f.get).toHaveBeenCalledWith(run.workflowRunId)
      expect(f.markDispatchResult).toHaveBeenLastCalledWith(
        expect.objectContaining({
          status: status === 'completed' ? 'completed' : 'dispatch_failed',
          workflowRunId: run.workflowRunId,
          error: status === 'completed' ? null : `workflow_run_${status}`
        })
      )
    }
  )
  it('polls an accepted run through its original getter until it completes', async () => {
    vi.useFakeTimers()
    const f = host()
    const pending = handleWorkflowAutomationDispatch({ ...request, ...f })
    await vi.advanceTimersByTimeAsync(0)
    f.record.status = 'completed'
    await vi.advanceTimersByTimeAsync(1_000)
    await pending
    expect(f.runV2).not.toHaveBeenCalled()
    expect(f.markDispatchResult).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'completed' })
    )
  })
  it.each(['missing', 'disconnected', 'wrong identity', 'wrong version'])(
    'keeps the last accepted state when its original run is %s',
    async (reason) => {
      const f = host()
      if (reason === 'missing') {
        f.get.mockResolvedValue(null)
      }
      if (reason === 'disconnected') {
        f.get.mockRejectedValue(new Error('offline'))
      }
      if (reason === 'wrong identity') {
        f.record.workflowRunId = 'another-run'
      }
      if (reason === 'wrong version') {
        f.record.definitionVersion = 9
      }
      f.record.status = 'completed'
      await handleWorkflowAutomationDispatch({ ...request, ...f })
      expect(f.runV2).not.toHaveBeenCalled()
      expect(f.markDispatchResult).not.toHaveBeenCalled()
    }
  )
  it('leaves explicit native and n8n records to their process owner', async () => {
    const f = host()
    for (const workflowRef of [
      { workflowId: 'workflow-1', version: 2, executionAuthority: 'native_orchestration' as const },
      {
        workflowId: 'workflow-1',
        version: '00000000-0000-4000-8000-000000000001',
        executionAuthority: 'n8n' as const,
        engineConnectionId: 'engine-1',
        webhookPath: 'studio-automation-retained'
      }
    ]) {
      await handleWorkflowAutomationDispatch({
        ...request,
        automation: { ...automation, workflowRef },
        ...f
      })
    }
    expect(f.runV2).not.toHaveBeenCalled()
    expect(f.get).not.toHaveBeenCalled()
    expect(f.markDispatchResult).not.toHaveBeenCalled()
  })
})
