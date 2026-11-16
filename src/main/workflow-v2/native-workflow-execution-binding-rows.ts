import type { OrchestrationDb } from '../runtime/orchestration/db'
import type {
  NativeWorkflowExecutionBinding,
  NativeWorkflowExecutionNodeBinding,
  NativeWorkflowNodeExecution
} from './native-workflow-execution-binding-repository'

/**
 * The persisted row shape of one node of a run, and the DDL names that define it.
 *
 * Why this lives apart from the repository: reading rows back (row → domain object) and reading
 * the frozen execution authority are pure functions of a row, so they are testable and reusable
 * without a database handle. The repository owns writes and schema; this module owns the shape.
 */
export type NativeWorkflowExecutionBindingRow = {
  workflow_run_id: string
  node_id: string
  ordinal: number
  correlation_id: string
  definition_version: number
  execution_plan_hash: string
  definition_json: string
  target_agent_id: string | null
  native_run_id: string
  native_task_id: string
  provider: string | null
  provider_session_id: string | null
  execution_host_id: string | null
  approved_root: string | null
  created_at: string
}

export const NATIVE_WORKFLOW_BINDING_TABLE = 'studio_workflow_execution_bindings'
export const NATIVE_WORKFLOW_BINDING_LEGACY_TABLE = 'studio_workflow_execution_bindings_single_node'
export const NATIVE_WORKFLOW_BINDING_COLUMNS = `workflow_run_id, node_id, ordinal, correlation_id, definition_version,
  execution_plan_hash, definition_json, target_agent_id, native_run_id, native_task_id,
  provider, provider_session_id, execution_host_id, approved_root, created_at`

export function ensureNativeWorkflowAuthorityColumns(db: OrchestrationDb): void {
  const columns = db.db.prepare(`PRAGMA table_info(${NATIVE_WORKFLOW_BINDING_TABLE})`).all()
  db.db.exec('BEGIN IMMEDIATE')
  try {
    for (const name of ['execution_host_id', 'approved_root']) {
      if (
        columns.some(
          (column) =>
            typeof column === 'object' &&
            column !== null &&
            'name' in column &&
            column.name === name
        )
      ) {
        continue
      }
      // Historical rows remain NULL; migration cannot certify their execution roots.
      db.db.exec(`ALTER TABLE ${NATIVE_WORKFLOW_BINDING_TABLE} ADD COLUMN ${name} TEXT`)
    }
    db.db.exec('COMMIT')
  } catch (error) {
    db.db.exec('ROLLBACK')
    throw error
  }
}

/**
 * The frozen authority of a node, or null when the row carries none.
 *
 * Why both fields together: a host without a root (or the reverse) is a half fact; returning it
 * would invite a caller to infer the missing half. Absent means unverifiable.
 */
export function readFrozenAuthority(
  execution: NativeWorkflowNodeExecution
): { executionHostId: string; approvedRoot: string } | null {
  if (!execution.execution_host_id || !execution.approved_root) {
    return null
  }
  return {
    executionHostId: execution.execution_host_id,
    approvedRoot: execution.approved_root
  }
}

/**
 * The legacy shape made `workflow_run_id` alone the primary key, so a run had one row.
 * `node_id` as the second primary-key column is what marks the current shape.
 */
export function hasLegacySingleNodeShape(db: OrchestrationDb): boolean {
  const columns = db.db.prepare(`PRAGMA table_info(${NATIVE_WORKFLOW_BINDING_TABLE})`).all()
  if (columns.length === 0) {
    return false
  }
  return columns.find((column) => column.name === 'node_id')?.pk !== 2
}

export function groupBindings(
  rows: readonly NativeWorkflowExecutionBindingRow[]
): NativeWorkflowExecutionBinding[] {
  const byRunId = new Map<string, NativeWorkflowExecutionBindingRow[]>()
  for (const row of rows) {
    const existing = byRunId.get(row.workflow_run_id)
    if (existing) {
      existing.push(row)
    } else {
      byRunId.set(row.workflow_run_id, [row])
    }
  }
  return [...byRunId.values()].map(composeBinding)
}

export function composeBinding(
  rows: readonly NativeWorkflowExecutionBindingRow[]
): NativeWorkflowExecutionBinding {
  const [first] = rows
  if (!first) {
    throw new Error('workflow_native_binding_rows_missing')
  }
  return {
    workflow_run_id: first.workflow_run_id,
    correlation_id: first.correlation_id,
    definition_version: first.definition_version,
    execution_plan_hash: first.execution_plan_hash,
    definition_json: first.definition_json,
    native_run_id: first.native_run_id,
    created_at: first.created_at,
    nodes: rows.map(composeNode)
  }
}

function composeNode(row: NativeWorkflowExecutionBindingRow): NativeWorkflowExecutionNodeBinding {
  return {
    node_id: row.node_id,
    ordinal: row.ordinal,
    native_task_id: row.native_task_id,
    execution: composeExecution(row)
  }
}

/**
 * All three provider facts and the frozen authority are written together or not at all, so a
 * partial set means corruption rather than a node that simply has not been dispatched yet.
 */
function composeExecution(
  row: NativeWorkflowExecutionBindingRow
): NativeWorkflowNodeExecution | null {
  const targetAgentId = row.target_agent_id
  const provider = row.provider
  const providerSessionId = row.provider_session_id
  if (targetAgentId === null && provider === null && providerSessionId === null) {
    return null
  }
  if (targetAgentId === null || provider === null || providerSessionId === null) {
    throw new Error('workflow_native_binding_execution_partial')
  }
  const authority =
    row.execution_host_id === null && row.approved_root === null
      ? {}
      : row.execution_host_id === null || row.approved_root === null
        ? // A half-written authority would let a caller read the present half and infer the rest;
          // the two are one fact and a partial set is corruption.
          (() => {
            throw new Error('workflow_native_binding_authority_partial')
          })()
        : { execution_host_id: row.execution_host_id, approved_root: row.approved_root }
  return {
    target_agent_id: targetAgentId,
    provider,
    provider_session_id: providerSessionId,
    ...authority
  }
}
