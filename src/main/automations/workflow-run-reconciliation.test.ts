import { describe, expect, it, vi } from 'vitest'
import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import type { AutomationRun } from '../../shared/automations-types'
import { reconcileAutomationWorkflowRuns } from './workflow-run-reconciliation'

describe('reconcileAutomationWorkflowRuns', () => {
  it('closes a persisted native-authority terminal run after restart', async () => {
    const automationRun = {
      id: 'automation-run-1',
      status: 'dispatched',
      workflowRunId: 'workflow-run-1'
    } as AutomationRun
    const workflowRun = {
      workflowRunId: 'workflow-run-1',
      status: 'completed',
      executionAuthority: 'native_orchestration'
    } as WorkflowRunRecord
    const markDispatchResult = vi.fn(async () => automationRun)

    await reconcileAutomationWorkflowRuns(
      {
        owner: {},
        listAutomationRuns: () => [automationRun],
        getWorkflowRuns: () => [workflowRun]
      },
      markDispatchResult
    )

    expect(markDispatchResult).toHaveBeenCalledWith({
      runId: automationRun.id,
      status: 'completed',
      sessionKind: 'workflow',
      workflowRunId: workflowRun.workflowRunId,
      error: null
    })
  })

  it('keeps one in-flight pass per owner across overlapping calls', async () => {
    const automationRun = {
      id: 'automation-run-1',
      status: 'dispatched',
      workflowRunId: 'workflow-run-1'
    } as AutomationRun
    const workflowRun = {
      workflowRunId: 'workflow-run-1',
      status: 'completed'
    } as WorkflowRunRecord
    // Why: the mutex must be keyed on a stable owner, not on a per-call wrapper.
    // A fresh wrapper per call made every pass its own owner, so both passes
    // wrote the same terminal state.
    const owner = {}
    let releaseFirst: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    const markDispatchResult = vi.fn(async () => {
      await gate
      return automationRun
    })
    const source = () => ({
      owner,
      listAutomationRuns: () => [automationRun],
      getWorkflowRuns: () => [workflowRun]
    })

    const first = reconcileAutomationWorkflowRuns(source(), markDispatchResult)
    const second = reconcileAutomationWorkflowRuns(source(), markDispatchResult)
    releaseFirst()
    await Promise.all([first, second])

    expect(markDispatchResult).toHaveBeenCalledTimes(1)
  })
})
