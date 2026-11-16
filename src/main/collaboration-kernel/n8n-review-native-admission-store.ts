import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import type { CollaborationDatabase } from './collaboration-kernel-database'
import { withImmediateTransaction } from './collaboration-transaction'
import { n8nAgentTaskRequestKey } from '../workflow-n8n/n8n-native-agent-task'
import { N8nReviewNativeAdmissionRecordSchema } from '../workflow-n8n/n8n-review-native-admission-types'

const row = z.object({ admission_json: z.string() })

/** Frozen admission and transport evidence only. The native queue remains the task state owner. */
export class N8nReviewNativeAdmissionStore {
  constructor(private readonly db: CollaborationDatabase) {}

  get(key: string) {
    const found = this.db
      .prepare('SELECT admission_json FROM n8n_review_native_admissions WHERE request_key = ?')
      .get(key)
    return found
      ? N8nReviewNativeAdmissionRecordSchema.parse(JSON.parse(row.parse(found).admission_json))
      : null
  }

  put(input: unknown) {
    const record = N8nReviewNativeAdmissionRecordSchema.parse(input)
    const key = n8nAgentTaskRequestKey(record.identity, record.bridgeConnectionId)
    return withImmediateTransaction(this.db, () => {
      const existing = this.get(key)
      if (existing) {
        const {
          queueItemId: _queue,
          inputReceipt: _receipt,
          outputRefs: _output,
          ...frozen
        } = existing
        const {
          queueItemId: _newQueue,
          inputReceipt: _newReceipt,
          outputRefs: _newOutput,
          ...incoming
        } = record
        if (
          !isDeepStrictEqual(frozen, incoming) ||
          (existing.queueItemId &&
            record.queueItemId &&
            existing.queueItemId !== record.queueItemId) ||
          (existing.inputReceipt &&
            record.inputReceipt &&
            !isDeepStrictEqual(existing.inputReceipt, record.inputReceipt)) ||
          (existing.outputRefs &&
            record.outputRefs &&
            !isDeepStrictEqual(existing.outputRefs, record.outputRefs))
        ) {
          throw new Error('n8n_review_admission_conflict')
        }
        const updated = {
          ...existing,
          ...(record.queueItemId
            ? { queueItemId: record.queueItemId, inputReceipt: record.inputReceipt }
            : {}),
          ...(record.outputRefs ? { outputRefs: record.outputRefs } : {})
        }
        if (isDeepStrictEqual(existing, updated)) {
          return existing
        }
        this.db
          .prepare(
            'UPDATE n8n_review_native_admissions SET admission_json = ? WHERE request_key = ?'
          )
          .run(JSON.stringify(updated), key)
        return updated
      }
      const other = this.db
        .prepare(
          'SELECT request_key FROM n8n_review_native_admissions WHERE workflow_run_id = ? AND node_id = ?'
        )
        .get(record.admission.workflowRunId, record.identity.nodeId)
      if (other) {
        throw new Error('n8n_review_admission_conflict')
      }
      this.db
        .prepare(
          'INSERT INTO n8n_review_native_admissions (request_key, workflow_run_id, node_id, admission_json) VALUES (?, ?, ?, ?)'
        )
        .run(key, record.admission.workflowRunId, record.identity.nodeId, JSON.stringify(record))
      return record
    })
  }
}
