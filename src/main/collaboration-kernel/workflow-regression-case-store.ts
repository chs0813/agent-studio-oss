import {
  WorkflowRegressionCaseSchema,
  WorkflowRegressionPreviewSchema,
  WorkflowRegressionArtifactConfirmationSchema,
  WorkflowRegressionRejectionCodeSchema,
  workflowRegressionCaseId,
  type WorkflowRegressionCase,
  type WorkflowRegressionPreview,
  type WorkflowRegressionRejectionCode
} from '../../shared/agent-studio/workflow-regression-case'
import {
  evaluateWorkflowRegressionCase,
  type WorkflowRegressionEvaluation
} from '../../shared/agent-studio/workflow-regression-harness'
import type { CollaborationDatabase } from './collaboration-kernel-database'
import { withImmediateTransaction } from './collaboration-transaction'

type CaseRow = { case_json: string }

/**
 * Stores confirmed regression cases beside the existing Workflow control
 * records. A preview is durable too, but remains pending until an operator
 * explicitly confirms it.
 */
export class WorkflowRegressionCaseStore {
  constructor(private readonly db: CollaborationDatabase) {}

  upsertPreview(input: unknown): { replayed: boolean; record: WorkflowRegressionCase } {
    const preview = WorkflowRegressionPreviewSchema.parse(input)
    const caseId = workflowRegressionCaseId(preview.previewId)
    return withImmediateTransaction(this.db, () => {
      const existing = this.db
        .prepare('SELECT case_json FROM workflow_regression_cases WHERE case_id = ?')
        .get(caseId) as CaseRow | undefined
      if (existing) {
        const record = WorkflowRegressionCaseSchema.parse(JSON.parse(existing.case_json))
        if (
          record.preview.previewId !== preview.previewId ||
          stablePreviewJson(record.preview) !== stablePreviewJson(preview)
        ) {
          throw new Error('workflow_regression_case_conflict')
        }
        return { replayed: true, record }
      }
      const record = WorkflowRegressionCaseSchema.parse({
        schemaVersion: 1,
        caseId,
        preview,
        status: 'pending',
        createdAt: preview.generatedAt,
        updatedAt: preview.generatedAt
      })
      this.insert(record)
      return { replayed: false, record }
    })
  }

  get(caseId: string): WorkflowRegressionCase | null {
    const row = this.db
      .prepare('SELECT case_json FROM workflow_regression_cases WHERE case_id = ?')
      .get(caseId) as CaseRow | undefined
    return row ? WorkflowRegressionCaseSchema.parse(JSON.parse(row.case_json)) : null
  }

  list(): WorkflowRegressionCase[] {
    const rows = this.db
      .prepare('SELECT case_json FROM workflow_regression_cases ORDER BY updated_at DESC, case_id')
      .all() as CaseRow[]
    return rows.map((row) => WorkflowRegressionCaseSchema.parse(JSON.parse(row.case_json)))
  }

  confirm(input: { caseId: string; actorId: string; confirmedAt: string }): {
    replayed: boolean
    record: WorkflowRegressionCase
  } {
    return withImmediateTransaction(this.db, () => {
      const current = this.require(input.caseId)
      if (current.status === 'confirmed') {
        return { replayed: true, record: current }
      }
      if (current.status !== 'pending') {
        throw new Error('workflow_regression_case_transition_conflict')
      }
      const record = WorkflowRegressionCaseSchema.parse({
        ...current,
        status: 'confirmed',
        updatedAt: input.confirmedAt,
        confirmedBy: input.actorId,
        confirmedAt: input.confirmedAt,
        artifactConfirmation:
          current.preview.input.artifacts.length > 0
            ? 'metadata_only_confirmed'
            : WorkflowRegressionArtifactConfirmationSchema.parse('not_applicable')
      })
      this.update(record)
      return { replayed: false, record }
    })
  }

  reject(input: {
    caseId: string
    rejectionCode: WorkflowRegressionRejectionCode
    rejectedAt: string
  }): { replayed: boolean; record: WorkflowRegressionCase } {
    const rejectionCode = WorkflowRegressionRejectionCodeSchema.parse(input.rejectionCode)
    return withImmediateTransaction(this.db, () => {
      const current = this.require(input.caseId)
      if (current.status === 'rejected') {
        return { replayed: true, record: current }
      }
      if (current.status !== 'pending') {
        throw new Error('workflow_regression_case_transition_conflict')
      }
      const record = WorkflowRegressionCaseSchema.parse({
        ...current,
        status: 'rejected',
        updatedAt: input.rejectedAt,
        rejectedAt: input.rejectedAt,
        rejectionCode
      })
      this.update(record)
      return { replayed: false, record }
    })
  }

  evaluate(input: { caseId: string; evaluatedAt: string }): {
    replayed: boolean
    record: WorkflowRegressionCase
  } {
    return withImmediateTransaction(this.db, () => {
      const current = this.require(input.caseId)
      if (current.evaluation) {
        return { replayed: true, record: current }
      }
      if (current.status !== 'confirmed') {
        throw new Error('workflow_regression_case_not_confirmed')
      }
      const evaluation: WorkflowRegressionEvaluation = evaluateWorkflowRegressionCase(
        current,
        input.evaluatedAt
      )
      const record = WorkflowRegressionCaseSchema.parse({
        ...current,
        evaluation,
        updatedAt: input.evaluatedAt
      })
      this.update(record)
      return { replayed: false, record }
    })
  }

  private require(caseId: string): WorkflowRegressionCase {
    const row = this.db
      .prepare('SELECT case_json FROM workflow_regression_cases WHERE case_id = ?')
      .get(caseId) as CaseRow | undefined
    if (!row) {
      throw new Error('workflow_regression_case_not_found')
    }
    return WorkflowRegressionCaseSchema.parse(JSON.parse(row.case_json))
  }

  private insert(record: WorkflowRegressionCase): void {
    this.db
      .prepare(
        `INSERT INTO workflow_regression_cases (
           case_id, workflow_run_id, node_id, status, case_json, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        record.caseId,
        record.preview.workflowRunId,
        record.preview.nodeId,
        record.status,
        JSON.stringify(record),
        record.createdAt,
        record.updatedAt
      )
  }

  private update(record: WorkflowRegressionCase): void {
    this.db
      .prepare(
        `UPDATE workflow_regression_cases
            SET status = ?, case_json = ?, updated_at = ?
          WHERE case_id = ?`
      )
      .run(record.status, JSON.stringify(record), record.updatedAt, record.caseId)
  }
}

function stablePreviewJson(preview: WorkflowRegressionPreview): string {
  return JSON.stringify({ ...preview, generatedAt: undefined })
}
