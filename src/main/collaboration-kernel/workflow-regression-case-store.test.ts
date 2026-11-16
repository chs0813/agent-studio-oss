import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openCollaborationDatabase } from './collaboration-kernel-database'
import { WorkflowRegressionCaseStore } from './workflow-regression-case-store'

const preview = {
  schemaVersion: 1 as const,
  previewId: `sha256:${'b'.repeat(64)}`,
  workflowRunId: 'run-1',
  workflowId: 'workflow-1',
  nodeId: 'node-1',
  attempt: 1,
  sourceStatus: 'failed' as const,
  reasonCode: 'node_failed' as const,
  definitionVersion: 2,
  executionPlanHash: `sha256:${'c'.repeat(64)}`,
  input: {
    references: [],
    artifacts: [],
    resultRefCount: 0,
    artifactRefCount: 0,
    valueRefCount: 0
  },
  expected: { outputMode: 'reply_ref' as const },
  redaction: 'metadata_only' as const,
  containsProviderText: false as const,
  generatedAt: '2026-09-15T09:00:00.000+08:00'
}

describe('WorkflowRegressionCaseStore', () => {
  it('persists pending, confirmation and replay across database reopen', () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-studio-regression-'))
    const path = join(directory, 'kernel.sqlite')
    const firstDb = openCollaborationDatabase(path)
    const first = new WorkflowRegressionCaseStore(firstDb)
    const created = first.upsertPreview(preview)
    expect(created.replayed).toBe(false)
    const replay = first.upsertPreview(preview)
    expect(replay.replayed).toBe(true)
    const confirmed = first.confirm({
      caseId: created.record.caseId,
      actorId: 'studio:local-user',
      confirmedAt: '2026-09-15T09:01:00.000+08:00'
    })
    expect(confirmed.record.status).toBe('confirmed')
    const evaluation = first.evaluate({
      caseId: created.record.caseId,
      evaluatedAt: '2026-09-15T09:01:30.000+08:00'
    })
    expect(evaluation.record.evaluation).toMatchObject({
      status: 'passed',
      authority: 'contract_only'
    })
    firstDb.close()

    const reopenedDb = openCollaborationDatabase(path)
    const reopened = new WorkflowRegressionCaseStore(reopenedDb)
    expect(reopened.get(created.record.caseId)).toMatchObject({
      caseId: created.record.caseId,
      status: 'confirmed',
      confirmedBy: 'studio:local-user',
      evaluation: { status: 'passed' }
    })
    expect(
      reopened.confirm({
        caseId: created.record.caseId,
        actorId: 'studio:other-user',
        confirmedAt: '2026-09-15T09:02:00.000+08:00'
      }).replayed
    ).toBe(true)
    expect(
      reopened.evaluate({
        caseId: created.record.caseId,
        evaluatedAt: '2026-09-15T09:03:00.000+08:00'
      }).replayed
    ).toBe(true)
    reopenedDb.close()
    rmSync(directory, { recursive: true, force: true })
  })

  it('rejects a confirmed case transition and never accepts a conflicting preview', () => {
    const db = openCollaborationDatabase(':memory:')
    const store = new WorkflowRegressionCaseStore(db)
    const created = store.upsertPreview(preview).record
    store.confirm({
      caseId: created.caseId,
      actorId: 'studio:local-user',
      confirmedAt: '2026-09-15T09:01:00.000+08:00'
    })
    expect(() =>
      store.reject({
        caseId: created.caseId,
        rejectionCode: 'other',
        rejectedAt: '2026-09-15T09:02:00.000+08:00'
      })
    ).toThrow('workflow_regression_case_transition_conflict')
    expect(() => store.upsertPreview({ ...preview, workflowRunId: 'different-run' })).toThrow(
      'workflow_regression_case_conflict'
    )
    db.close()
  })

  it('does not evaluate a pending case', () => {
    const db = openCollaborationDatabase(':memory:')
    const store = new WorkflowRegressionCaseStore(db)
    const created = store.upsertPreview(preview).record
    expect(() =>
      store.evaluate({
        caseId: created.caseId,
        evaluatedAt: '2026-09-15T09:01:00.000+08:00'
      })
    ).toThrow('workflow_regression_case_not_confirmed')
    db.close()
  })
})
