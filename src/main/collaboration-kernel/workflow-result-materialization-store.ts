import type { ResultRef, ValueRef } from '../../shared/agent-studio/collaboration-kernel-types'
import { ValueRefSchema } from '../../shared/agent-studio/collaboration-kernel-types'
import type { JsonValue } from '../../shared/agent-studio/workflow-v2-types'
import type { CollaborationDatabase } from './collaboration-kernel-database'
import { withImmediateTransaction } from './collaboration-transaction'
import { createHash } from 'node:crypto'

type ValueRefRow = { value_ref_json: string }

/**
 * Data-plane snapshot for one provider result. It is intentionally separate
 * from collaboration_references: Task Bus keeps only the provider ResultRef,
 * while this table holds the bounded value needed by a Workflow consumer.
 */
export class WorkflowResultMaterializationStore {
  constructor(private readonly db: CollaborationDatabase) {}

  put(input: { resultRef: ResultRef; value: JsonValue; updatedAt: string }): ValueRef {
    const valueRef = ValueRefSchema.parse({
      schemaVersion: 1,
      refId: materializedValueRefId(input.resultRef.refId),
      kind: 'inline_json',
      scope: input.resultRef.scope,
      schemaId: 'workflow.provider-result.text.v1',
      value: input.value
    })
    const serialized = JSON.stringify(valueRef)
    return withImmediateTransaction(this.db, () => {
      const existing = this.db
        .prepare(
          'SELECT value_ref_json FROM workflow_result_materializations WHERE result_ref_id = ?'
        )
        .get(input.resultRef.refId) as ValueRefRow | undefined
      if (existing) {
        const current = ValueRefSchema.parse(JSON.parse(existing.value_ref_json))
        if (
          current.refId !== valueRef.refId ||
          current.scope.kind !== valueRef.scope.kind ||
          current.scope.id !== valueRef.scope.id
        ) {
          throw new Error('workflow_result_materialization_conflict')
        }
        if (existing.value_ref_json !== serialized) {
          this.db
            .prepare(
              `UPDATE workflow_result_materializations
                 SET value_ref_json = ?, updated_at = ?
               WHERE result_ref_id = ?`
            )
            .run(serialized, input.updatedAt, input.resultRef.refId)
        }
        return valueRef
      }
      this.db
        .prepare(
          `INSERT INTO workflow_result_materializations (
             result_ref_id, scope_kind, scope_id, value_ref_json, updated_at
           ) VALUES (?, ?, ?, ?, ?)`
        )
        .run(
          input.resultRef.refId,
          valueRef.scope.kind,
          valueRef.scope.id,
          serialized,
          input.updatedAt
        )
      return valueRef
    })
  }

  get(resultRefId: string): ValueRef | null {
    const row = this.db
      .prepare(
        'SELECT value_ref_json FROM workflow_result_materializations WHERE result_ref_id = ?'
      )
      .get(resultRefId) as ValueRefRow | undefined
    return row ? ValueRefSchema.parse(JSON.parse(row.value_ref_json)) : null
  }
}

function materializedValueRefId(resultRefId: string): string {
  return `workflow-value:${createHash('sha256').update(resultRefId).digest('hex')}`
}
