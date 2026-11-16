import { describe, expect, it } from 'vitest'
import {
  automationStatusForWorkflowRun,
  getAutomationWorkflowRunId,
  isTerminalWorkflowRunStatus,
  workflowRunFailureMessage
} from './automation-workflow-run'

describe('automation to workflow run identity', () => {
  it('is stable across retries of one automation occurrence', () => {
    expect(getAutomationWorkflowRunId('automation-1', 'run-2')).toBe(
      'automation:automation-1:run:run-2'
    )
    expect(getAutomationWorkflowRunId('automation-1', 'run-2')).toBe(
      getAutomationWorkflowRunId('automation-1', 'run-2')
    )
  })

  it('maps only Workflow terminal states to Automation terminal states', () => {
    expect(automationStatusForWorkflowRun('queued')).toBeNull()
    expect(automationStatusForWorkflowRun('running')).toBeNull()
    expect(automationStatusForWorkflowRun('waiting_approval')).toBeNull()
    expect(automationStatusForWorkflowRun('completed')).toBe('completed')
    expect(automationStatusForWorkflowRun('failed')).toBe('dispatch_failed')
    expect(automationStatusForWorkflowRun('blocked')).toBe('dispatch_failed')
    expect(automationStatusForWorkflowRun('cancelled')).toBe('dispatch_failed')
  })

  it('keeps the failure reason tied to the Workflow authority', () => {
    expect(isTerminalWorkflowRunStatus('completed')).toBe(true)
    expect(isTerminalWorkflowRunStatus('waiting_approval')).toBe(false)
    expect(workflowRunFailureMessage('failed')).toBe('workflow_run_failed')
    expect(workflowRunFailureMessage('blocked')).toBe('workflow_run_blocked')
    expect(workflowRunFailureMessage('cancelled')).toBe('workflow_run_cancelled')
    expect(workflowRunFailureMessage('completed')).toBeNull()
  })
})
