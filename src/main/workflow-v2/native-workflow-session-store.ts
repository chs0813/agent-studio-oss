import { z } from 'zod'
import { isDeepStrictEqual } from 'node:util'
import type { OrchestrationDb } from '../runtime/orchestration/db'
import { withImmediateTransaction } from '../collaboration-kernel/collaboration-transaction'
import {
  FrozenNativeSessionBindingSchema,
  NativeSessionPreparationSchema
} from '../../shared/native-session-preparation-schema'
import type { NativeSessionPreparation } from '../../shared/native-session-preparation'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'

const id = z.string().min(1).max(240)
const Scope = z
  .object({
    workflowRunId: id,
    nodeId: id,
    planHash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    agentId: id,
    provider: id,
    workspaceId: id,
    executionHostId: id,
    approvedRoot: z.string().min(1).max(32768),
    catalogWorkspace: z.literal(true).optional()
  })
  .strict()
const Content = z
  .object({ creation: NativeSessionPreparationSchema, binding: FrozenNativeSessionBindingSchema })
  .strict()
const Row = z.object({
  workflow_run_id: id,
  node_id: id,
  scope_json: z.string(),
  record_json: z.string(),
  revision: z.number().int().nonnegative()
})
export type NativeWorkflowSessionScope = z.infer<typeof Scope>
export type NativeWorkflowSessionRecord = NativeWorkflowSessionScope &
  z.infer<typeof Content> & { revision: number }
const TABLE = 'studio_workflow_node_sessions'

/** Preparation is journaled by the original native execution DB, before any creation RPC. */
export class NativeWorkflowSessionStore {
  constructor(private readonly owner: OrchestrationDb) {}

  private exists(): boolean {
    return !!this.owner.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(TABLE)
  }

  private ensureSchema(): void {
    this.owner.db.exec(`CREATE TABLE IF NOT EXISTS ${TABLE} (
      workflow_run_id TEXT NOT NULL, node_id TEXT NOT NULL, scope_json TEXT NOT NULL,
      record_json TEXT NOT NULL, revision INTEGER NOT NULL,
      PRIMARY KEY (workflow_run_id, node_id)
    ); CREATE UNIQUE INDEX IF NOT EXISTS studio_workflow_node_session_identity
      ON ${TABLE} (json_extract(record_json, '$.binding.agent'), json_extract(record_json, '$.binding.sessionId'))
      WHERE json_extract(record_json, '$.creation.state') IN ('bound', 'ready')`)
  }

  private parse(row: unknown): NativeWorkflowSessionRecord {
    const parsed = Row.parse(row)
    const scope = Scope.parse(JSON.parse(parsed.scope_json))
    if (scope.workflowRunId !== parsed.workflow_run_id || scope.nodeId !== parsed.node_id) {
      throw new Error('workflow_native_session_record_corrupt')
    }
    const content = Content.parse(JSON.parse(parsed.record_json))
    this.validate(scope, content.creation, content.binding)
    return { ...scope, ...content, revision: parsed.revision }
  }

  get(workflowRunId: string, nodeId: string): NativeWorkflowSessionRecord | null {
    if (!this.exists()) {
      return null
    }
    const row = this.owner.db
      .prepare(
        `SELECT workflow_run_id, node_id, scope_json, record_json, revision FROM ${TABLE} WHERE workflow_run_id = ? AND node_id = ?`
      )
      .get(workflowRunId, nodeId)
    return row ? this.parse(row) : null
  }

  list(workflowRunId: string): NativeWorkflowSessionRecord[] {
    if (!this.exists()) {
      return []
    }
    return this.owner.db
      .prepare(
        `SELECT workflow_run_id, node_id, scope_json, record_json, revision FROM ${TABLE} WHERE workflow_run_id = ? ORDER BY node_id`
      )
      .all(workflowRunId)
      .map((row) => this.parse(row))
  }

  preparationIssue(workflowRunId: string, planHash: string): string | null {
    const records = this.list(workflowRunId)
    if (records.some((record) => record.planHash !== planHash)) {
      return 'workflow_native_session_scope_changed'
    }
    return records.some((record) => record.creation.state === 'creating')
      ? 'workflow_native_session_creation_unconfirmed'
      : null
  }

  claim(
    scopeInput: NativeWorkflowSessionScope,
    creation: NativeSessionPreparation,
    binding: NativeSessionBinding
  ): NativeWorkflowSessionRecord {
    const scope = Scope.parse(scopeInput)
    const content = Content.parse({ creation, binding })
    this.validate(scope, content.creation, content.binding)
    if (creation.state !== 'pending') {
      throw new Error('workflow_native_session_pending_required')
    }
    this.ensureSchema()
    return withImmediateTransaction(this.owner.db, () => {
      const existing = this.get(scope.workflowRunId, scope.nodeId)
      if (existing) {
        if (!isDeepStrictEqual(Scope.strip().parse(existing), scope)) {
          throw new Error('workflow_native_session_scope_changed')
        }
        return existing
      }
      this.owner.db
        .prepare(
          `INSERT INTO ${TABLE} (workflow_run_id, node_id, scope_json, record_json, revision) VALUES (?, ?, ?, ?, 0)`
        )
        .run(scope.workflowRunId, scope.nodeId, JSON.stringify(scope), JSON.stringify(content))
      return { ...scope, ...content, revision: 0 }
    })
  }

  save(
    previous: NativeWorkflowSessionRecord,
    creation: NativeSessionPreparation,
    binding: NativeSessionBinding
  ): NativeWorkflowSessionRecord {
    const scope = Scope.strip().parse(previous)
    const content = Content.parse({ creation, binding })
    this.validate(scope, content.creation, content.binding)
    if (
      creation.creationId !== previous.creation.creationId ||
      !isDeepStrictEqual(creation.sourceBinding, previous.creation.sourceBinding) ||
      !isDeepStrictEqual(creation.executionWorkspace, previous.creation.executionWorkspace)
    ) {
      throw new Error('workflow_native_session_source_changed')
    }
    const phases: Record<
      NativeSessionPreparation['state'],
      readonly NativeSessionPreparation['state'][]
    > = {
      pending: ['pending', 'creating'],
      creating: ['bound'],
      bound: ['bound', 'ready'],
      ready: []
    }
    if (!phases[previous.creation.state].includes(creation.state)) {
      throw new Error('workflow_native_session_transition_invalid')
    }
    const result = this.owner.db
      .prepare(`UPDATE ${TABLE} SET record_json = ?, revision = revision + 1
      WHERE workflow_run_id = ? AND node_id = ? AND revision = ? AND scope_json = ?`)
      .run(
        JSON.stringify(content),
        previous.workflowRunId,
        previous.nodeId,
        previous.revision,
        JSON.stringify(scope)
      )
    if (Number(result.changes) !== 1) {
      throw new Error('workflow_native_session_creation_conflict')
    }
    return { ...scope, ...content, revision: previous.revision + 1 }
  }

  reserved(binding: NativeSessionBinding, workflowRunId: string, nodeId: string): boolean {
    if (!this.exists()) {
      return false
    }
    return !!this.owner.db
      .prepare(`SELECT node_id FROM ${TABLE}
      WHERE json_extract(record_json, '$.creation.state') IN ('bound', 'ready')
        AND json_extract(record_json, '$.binding.agent') = ? AND json_extract(record_json, '$.binding.sessionId') = ?
        AND NOT (workflow_run_id = ? AND node_id = ?) LIMIT 1`)
      .get(binding.agent, binding.sessionId, workflowRunId, nodeId)
  }

  private validate(
    scope: NativeWorkflowSessionScope,
    creation: z.infer<typeof NativeSessionPreparationSchema>,
    binding: z.infer<typeof FrozenNativeSessionBindingSchema>
  ): void {
    const source = creation.sourceBinding
    if (
      source.agent !== scope.provider ||
      source.managedAgentId !== scope.agentId ||
      binding.agent !== scope.provider ||
      binding.managedAgentId !== scope.agentId ||
      creation.executionWorkspace?.workspaceId !== scope.workspaceId ||
      creation.executionWorkspace.executionHostId !== scope.executionHostId ||
      creation.executionWorkspace.cwd !== scope.approvedRoot
    ) {
      throw new Error('workflow_native_session_scope_invalid')
    }
    const bound = creation.state === 'bound' || creation.state === 'ready'
    if (
      bound
        ? binding.sessionId === source.sessionId || binding.cwd !== scope.approvedRoot
        : !isDeepStrictEqual(binding, source)
    ) {
      throw new Error('workflow_native_session_binding_invalid')
    }
  }
}
