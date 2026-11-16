import { describe, expect, it } from 'vitest'
import {
  normalizeAutomationWorkflowRef,
  isN8nAutomationWorkflowRef
} from './automation-workflow-ref'
describe('automation original n8n reference', () => {
  const ref = {
    workflowId: 'original',
    version: 'ba5039ef-2ae9-4461-b2cc-9f52a96dfe5d',
    executionAuthority: 'n8n',
    engineConnectionId: 'n8n-tag:original',
    webhookPath: 'studio-automation-existing'
  }
  it('preserves the original service/version and legacy published references', () => {
    expect(normalizeAutomationWorkflowRef(ref)).toEqual(ref)
    expect(isN8nAutomationWorkflowRef(ref)).toBe(true)
    expect(normalizeAutomationWorkflowRef({ workflowId: 'legacy', version: 2 })).toEqual({
      workflowId: 'legacy',
      version: 2
    })
  })
  it('rejects missing service identity, fake versions and arbitrary webhook routes', () => {
    expect(() =>
      normalizeAutomationWorkflowRef({ ...ref, engineConnectionId: undefined })
    ).toThrow()
    expect(() => normalizeAutomationWorkflowRef({ ...ref, version: 1 })).toThrow()
    expect(() =>
      normalizeAutomationWorkflowRef({ ...ref, webhookPath: '../credentials' })
    ).toThrow()
  })
})
