import type { OrchestrationDb } from '../runtime/orchestration/db'
import { readNativeWorkflowCompletionReceipt } from './native-workflow-completion-receipt'
import {
  NATIVE_WORKFLOW_BINDING_COLUMNS,
  NATIVE_WORKFLOW_BINDING_LEGACY_TABLE,
  NATIVE_WORKFLOW_BINDING_TABLE,
  composeBinding,
  ensureNativeWorkflowAuthorityColumns,
  groupBindings,
  hasLegacySingleNodeShape,
  readFrozenAuthority,
  type NativeWorkflowExecutionBindingRow
} from './native-workflow-execution-binding-rows'

/** Execution authority is frozen before dispatch, never re-signed from the mutable registry. */
export type NativeWorkflowNodeExecutionAuthority = {
  execution_host_id: string
  approved_root: string
}

/** Resolved provider identity; review runs may pin it before dispatch, without completion. */
export type NativeWorkflowNodeExecution = {
  target_agent_id: string
  provider: string
  provider_session_id: string
} & Partial<NativeWorkflowNodeExecutionAuthority>

/** One node of a V2 Workflow run: which native Task carries it, and on which provider session. */
export type NativeWorkflowExecutionNodeBinding = {
  node_id: string
  /** Topological index from the compiled plan; the only ordering authority. */
  ordinal: number
  native_task_id: string
  /** Null until resolution; review admission may pin this while the native Task is pending. */
  execution: NativeWorkflowNodeExecution | null
}

/**
 * One V2 Workflow run: run-level identity plus every node it materialized.
 *
 * Why one row per node: the node↔task join is the only part of the run that the mapping
 * layer cannot recompute from the persisted definition after a restart, so it is stored
 * per node rather than once per run. Native tables remain the only status owner.
 */
export type NativeWorkflowExecutionBinding = {
  workflow_run_id: string
  correlation_id: string
  definition_version: number
  execution_plan_hash: string
  definition_json: string
  native_run_id: string
  created_at: string
  nodes: NativeWorkflowExecutionNodeBinding[]
}

const TABLE = NATIVE_WORKFLOW_BINDING_TABLE
const LEGACY_TABLE = NATIVE_WORKFLOW_BINDING_LEGACY_TABLE
const COLUMNS = NATIVE_WORKFLOW_BINDING_COLUMNS

/** Durable business-to-execution identity join; native tables remain the only status owner. */
export class NativeWorkflowExecutionBindingRepository {
  constructor(private readonly orchestrationDb: OrchestrationDb) {
    this.prepareSchema()
  }

  getIdentity(workflowRunId: string) {
    const binding = this.get(workflowRunId)
    return binding
      ? {
          nativeRunId: binding.native_run_id,
          correlationId: binding.correlation_id,
          definitionVersion: binding.definition_version,
          executionPlanHash: binding.execution_plan_hash
        }
      : null
  }

  getNodeIdentity(workflowRunId: string, nodeId: string) {
    const binding = this.get(workflowRunId)
    const node = binding?.nodes.find((entry) => entry.node_id === nodeId)
    if (!binding || !node?.execution) {
      return null
    }
    const identity = {
      workflowRunId: binding.workflow_run_id,
      nativeRunId: binding.native_run_id,
      nodeId: node.node_id,
      taskId: node.native_task_id,
      targetAgentId: node.execution.target_agent_id,
      provider: node.execution.provider,
      sessionId: node.execution.provider_session_id
    }
    return {
      ...identity,
      // The execution authority frozen when this node's turn opened, or null when the row
      // predates freezing (or was never dispatched). Null is not "no root" — it is "no recorded
      // authorization", which callers must treat as unverifiable rather than re-derive.
      authority: readFrozenAuthority(node.execution),
      completion: readNativeWorkflowCompletionReceipt(this.orchestrationDb, identity)
    }
  }

  /**
   * The host + root frozen for one node at dispatch, or null when none was recorded.
   *
   * Why this is a read of the binding and nothing else: the whole point of freezing is that a
   * later caller cannot get a *different* answer than the one the run was authorized under. A row
   * with no frozen authority is unverifiable rather than defaulted, so historic rows fail closed.
   */
  getNodeExecutionAuthority(
    workflowRunId: string,
    nodeId: string
  ): { executionHostId: string; approvedRoot: string } | null {
    const binding = this.get(workflowRunId)
    const node = binding?.nodes.find((entry) => entry.node_id === nodeId)
    if (!node?.execution) {
      return null
    }
    return readFrozenAuthority(node.execution)
  }

  insert(binding: NativeWorkflowExecutionBinding): NativeWorkflowExecutionBinding {
    // Why: an empty node list would persist a run whose node↔task mapping is silently lost.
    if (binding.nodes.length === 0) {
      throw new Error('workflow_native_binding_nodes_missing')
    }
    const statement = this.orchestrationDb.db.prepare(
      `INSERT INTO ${TABLE} (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    const db = this.orchestrationDb.db
    // Why: a run's nodes are one mapping; a partial write would leave it unrecoverable.
    const standalone = !db.isTransaction
    db.exec(standalone ? 'BEGIN IMMEDIATE' : 'SAVEPOINT native_workflow_binding')
    try {
      for (const node of binding.nodes) {
        statement.run(
          binding.workflow_run_id,
          node.node_id,
          node.ordinal,
          binding.correlation_id,
          binding.definition_version,
          binding.execution_plan_hash,
          binding.definition_json,
          node.execution?.target_agent_id ?? null,
          binding.native_run_id,
          node.native_task_id,
          node.execution?.provider ?? null,
          node.execution?.provider_session_id ?? null,
          node.execution?.execution_host_id ?? null,
          node.execution?.approved_root ?? null,
          binding.created_at
        )
      }
      db.exec(standalone ? 'COMMIT' : 'RELEASE native_workflow_binding')
    } catch (error) {
      if (standalone) {
        db.exec('ROLLBACK')
      } else {
        db.exec('ROLLBACK TO native_workflow_binding')
        db.exec('RELEASE native_workflow_binding')
      }
      throw error
    }
    return binding
  }

  /**
   * Record the provider facts of one node, the moment that node's turn opens.
   *
   * Why this is not part of `insert`: the node↔task mapping is written once for the whole run,
   * while a node's session only exists once that node is dispatched. `execution` is a per-node
   * column for exactly this reason, and both cancellation and restart reconciliation read it —
   * so a node that is in flight must be findable here, not only in memory.
   *
   * Idempotent by design: a retried or replayed drive re-binds the same node to the same
   * session. Only a *different* session means the durable row and the run disagree.
   */
  bindNodeExecution(input: {
    workflowRunId: string
    nodeId: string
    execution: NativeWorkflowNodeExecution
  }): void {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixed SELECT reads columns whose types and nullability are owned by this repository DDL.
    const row = this.orchestrationDb.db
      .prepare(
        `SELECT target_agent_id, provider, provider_session_id, execution_host_id, approved_root
         FROM ${TABLE} WHERE workflow_run_id = ? AND node_id = ?`
      )
      .get(input.workflowRunId, input.nodeId) as
      | {
          target_agent_id: string | null
          provider: string | null
          provider_session_id: string | null
          execution_host_id: string | null
          approved_root: string | null
        }
      | undefined
    if (!row) {
      throw new Error('workflow_native_binding_node_missing')
    }
    const requestedHost = input.execution.execution_host_id ?? null
    const requestedRoot = input.execution.approved_root ?? null
    if ((requestedHost === null) !== (requestedRoot === null)) {
      throw new Error('workflow_native_binding_authority_partial')
    }
    // The provider facts are written together or not at all, so a node either has all three (a
    // dispatched or admission-pinned turn) or none. A partial provider set is corruption, not a
    // node that has not been dispatched.
    const providerUnbound =
      row.target_agent_id === null && row.provider === null && row.provider_session_id === null
    const providerUnchanged =
      row.target_agent_id === input.execution.target_agent_id &&
      row.provider === input.execution.provider &&
      row.provider_session_id === input.execution.provider_session_id
    if (!providerUnbound && !providerUnchanged) {
      throw new Error('workflow_native_binding_execution_conflict')
    }
    // Why adding a frozen authority is allowed but changing one is not: a review run pins the
    // provider identity at admission (so the row is already provider-bound with no authority), and
    // the authority is only known once the turn opens. So the FIRST write of a frozen root fills
    // it in; a row that already records one is the run's authorization and a different value — a
    // widened or moved workspace on a re-dispatch — must be refused, never applied.
    const authorityMissing = row.execution_host_id === null && row.approved_root === null
    const authorityUnchanged =
      (requestedHost === null && requestedRoot === null) ||
      (row.execution_host_id === requestedHost && row.approved_root === requestedRoot)
    if (!authorityMissing && !authorityUnchanged) {
      throw new Error('workflow_native_binding_execution_conflict')
    }
    // Idempotent by design: a retried or replayed drive re-binds the same node to the same session
    // and (once frozen) the same root, and that is a no-op rather than a write.
    if (providerUnchanged && (authorityUnchanged || requestedHost === null)) {
      return
    }
    this.orchestrationDb.db
      .prepare(
        `UPDATE ${TABLE} SET target_agent_id = ?, provider = ?, provider_session_id = ?,
           execution_host_id = ?, approved_root = ?
         WHERE workflow_run_id = ? AND node_id = ?`
      )
      .run(
        input.execution.target_agent_id,
        input.execution.provider,
        input.execution.provider_session_id,
        // A later bind that carries no authority must not erase a frozen one; COALESCE keeps the
        // recorded value and only fills a genuinely missing field.
        requestedHost ?? row.execution_host_id,
        requestedRoot ?? row.approved_root,
        input.workflowRunId,
        input.nodeId
      )
  }

  get(workflowRunId: string): NativeWorkflowExecutionBinding | null {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixed SELECT reads columns whose types and nullability are owned by this repository DDL.
    const rows = this.orchestrationDb.db
      .prepare(`SELECT * FROM ${TABLE} WHERE workflow_run_id = ? ORDER BY ordinal ASC`)
      .all(workflowRunId) as NativeWorkflowExecutionBindingRow[]
    return rows.length > 0 ? composeBinding(rows) : null
  }

  list(): NativeWorkflowExecutionBinding[] {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixed SELECT reads columns whose types and nullability are owned by this repository DDL.
    const rows = this.orchestrationDb.db
      .prepare(`SELECT * FROM ${TABLE} ORDER BY created_at DESC, workflow_run_id ASC, ordinal ASC`)
      .all() as NativeWorkflowExecutionBindingRow[]
    return groupBindings(rows)
  }

  private prepareSchema(): void {
    const legacy = hasLegacySingleNodeShape(this.orchestrationDb)
    if (legacy) {
      this.orchestrationDb.db.exec(`ALTER TABLE ${TABLE} RENAME TO ${LEGACY_TABLE}`)
    }
    this.orchestrationDb.db.exec(`
      CREATE TABLE IF NOT EXISTS ${TABLE} (
        workflow_run_id TEXT NOT NULL,
        node_id TEXT NOT NULL,
        ordinal INTEGER NOT NULL,
        correlation_id TEXT NOT NULL,
        definition_version INTEGER NOT NULL,
        execution_plan_hash TEXT NOT NULL,
        definition_json TEXT NOT NULL,
        target_agent_id TEXT,
        native_run_id TEXT NOT NULL,
        native_task_id TEXT NOT NULL UNIQUE,
        provider TEXT,
        provider_session_id TEXT,
        execution_host_id TEXT,
        approved_root TEXT,
        created_at TEXT NOT NULL,
        PRIMARY KEY (workflow_run_id, node_id)
      )
    `)
    ensureNativeWorkflowAuthorityColumns(this.orchestrationDb)
    if (legacy) {
      // Why: the legacy table held exactly one node per run, so ordinal 0 is that node.
      this.orchestrationDb.db.exec(`
        INSERT INTO ${TABLE} (${COLUMNS})
        SELECT workflow_run_id, node_id, 0, correlation_id, definition_version,
          execution_plan_hash, definition_json, target_agent_id, native_run_id,
          native_task_id, provider, provider_session_id, NULL, NULL, created_at
        FROM ${LEGACY_TABLE};
        DROP TABLE ${LEGACY_TABLE}
      `)
    }
  }
}
