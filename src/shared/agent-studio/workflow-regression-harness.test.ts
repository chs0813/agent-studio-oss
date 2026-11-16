import { describe, expect, it } from 'vitest'
import { evaluateWorkflowRegressionCase } from './workflow-regression-harness'
import type { WorkflowRegressionCase } from './workflow-regression-case'

const confirmedCase: WorkflowRegressionCase = {
  schemaVersion: 1,
  caseId: `workflow-regression:sha256:${'a'.repeat(64)}`,
  preview: {
    schemaVersion: 1,
    previewId: `sha256:${'b'.repeat(64)}`,
    workflowRunId: 'run-1',
    workflowId: 'workflow-1',
    nodeId: 'node-1',
    attempt: 1,
    sourceStatus: 'failed',
    reasonCode: 'node_failed',
    input: {
      references: [
        {
          fromNodeId: 'source',
          bindingPath: 'bindings.input'
        }
      ],
      artifacts: [],
      resultRefCount: 1,
      artifactRefCount: 0,
      valueRefCount: 0
    },
    expected: { outputMode: 'structured' },
    redaction: 'metadata_only',
    containsProviderText: false,
    generatedAt: '2026-09-15T10:00:00.000+08:00'
  },
  status: 'confirmed',
  createdAt: '2026-09-15T10:00:00.000+08:00',
  updatedAt: '2026-09-15T10:01:00.000+08:00',
  confirmedBy: 'studio:local-user',
  confirmedAt: '2026-09-15T10:01:00.000+08:00',
  artifactConfirmation: 'not_applicable'
}

describe('workflow regression harness', () => {
  it('produces a deterministic contract-only pass without business acceptance', () => {
    const first = evaluateWorkflowRegressionCase(confirmedCase, '2026-09-15T10:02:00.000+08:00')
    const second = evaluateWorkflowRegressionCase(confirmedCase, '2026-09-15T10:03:00.000+08:00')
    expect(first.evaluationId).toBe(second.evaluationId)
    expect(first.status).toBe('passed')
    expect(first.authority).toBe('contract_only')
    expect(first.businessAcceptance).toBe('unknown')
    expect(first.checks).toHaveLength(7)
  })

  it('records a failed check when the case is not confirmed', () => {
    const evaluation = evaluateWorkflowRegressionCase({
      ...confirmedCase,
      status: 'rejected'
    })
    expect(evaluation.status).toBe('failed')
    expect(evaluation.checks.find((check) => check.id === 'confirmed_case')?.passed).toBe(false)
  })
})
