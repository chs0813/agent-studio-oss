import { describe, expect, it } from 'vitest'
import { isAutomationWorkflowRef, normalizeAutomationWorkflowRef } from './automation-workflow-ref'

describe('automation workflow references', () => {
  it('normalizes an immutable published version and JSON input', () => {
    expect(
      normalizeAutomationWorkflowRef({
        workflowId: 'weekly-audit',
        version: 3,
        input: { repo: 'agent-studio', dryRun: true }
      })
    ).toEqual({
      workflowId: 'weekly-audit',
      version: 3,
      input: { repo: 'agent-studio', dryRun: true }
    })
  })

  it('rejects malformed or draft-less references before persistence', () => {
    expect(isAutomationWorkflowRef({ workflowId: 'weekly-audit', version: 0 })).toBe(false)
    expect(() => normalizeAutomationWorkflowRef({ workflowId: 'weekly-audit' })).toThrow(
      'automation_workflow_reference_invalid'
    )
    expect(() =>
      normalizeAutomationWorkflowRef({ workflowId: 'weekly-audit', version: 1, extra: true })
    ).toThrow('automation_workflow_reference_invalid')
  })

  it('preserves native authority only as an explicit opt-in', () => {
    expect(
      normalizeAutomationWorkflowRef({
        workflowId: 'weekly-audit',
        version: 3,
        executionAuthority: 'native_orchestration'
      })
    ).toMatchObject({ executionAuthority: 'native_orchestration' })
    expect(
      isAutomationWorkflowRef({
        workflowId: 'weekly-audit',
        version: 3,
        executionAuthority: 'legacy_task_bus'
      })
    ).toBe(false)
  })

  it('treats an absent reference as the legacy terminal automation path', () => {
    expect(normalizeAutomationWorkflowRef(undefined)).toBeNull()
    expect(normalizeAutomationWorkflowRef(null)).toBeNull()
  })
})
