import { describe, expect, it } from 'vitest'

import { OrchestrationDb } from '../runtime/orchestration/db'
import {
  NativeWorkflowExecutionBindingRepository,
  type NativeWorkflowExecutionBinding,
  type NativeWorkflowExecutionNodeBinding
} from './native-workflow-execution-binding-repository'

/** The pre-multi-node shape: `workflow_run_id` alone was the primary key. */
const LEGACY_DDL = `
  CREATE TABLE studio_workflow_execution_bindings (
    workflow_run_id TEXT PRIMARY KEY,
    correlation_id TEXT NOT NULL,
    definition_version INTEGER NOT NULL,
    execution_plan_hash TEXT NOT NULL,
    definition_json TEXT NOT NULL,
    node_id TEXT NOT NULL,
    target_agent_id TEXT NOT NULL,
    native_run_id TEXT NOT NULL UNIQUE,
    native_task_id TEXT NOT NULL UNIQUE,
    provider TEXT NOT NULL,
    provider_session_id TEXT NOT NULL,
    created_at TEXT NOT NULL
  )
`

describe('native Workflow execution binding repository', () => {
  it('rolls back a partial nested mapping without rolling back unrelated outer work', () => {
    const db = new OrchestrationDb(':memory:')
    try {
      const repository = new NativeWorkflowExecutionBindingRepository(db)
      db.db.exec('BEGIN IMMEDIATE')
      const unrelated = db.createRun({
        objective: 'keep',
        coordinatorHandle: 'outer',
        coordinatorPaneKey: 'outer'
      })
      expect(() =>
        repository.insert(
          binding({ nodes: [node('duplicate', 0, 'one'), node('duplicate', 1, 'two')] })
        )
      ).toThrow()
      expect(db.db.isTransaction).toBe(true)
      expect(repository.get('workflow-1')).toBeNull()
      db.db.exec('COMMIT')
      expect(db.getRun(unrelated.id)?.objective).toBe('keep')
    } finally {
      db.close()
    }
  })
  it('round-trips one row per node and orders nodes by the compiled plan index', () => {
    const db = new OrchestrationDb(':memory:')
    try {
      const repository = new NativeWorkflowExecutionBindingRepository(db)
      repository.insert(
        binding({
          nodes: [
            node('after', 2, 'task-after'),
            node('left', 0, 'task-left', false),
            node('right', 1, 'task-right')
          ]
        })
      )

      const stored = repository.get('workflow-1')
      expect(stored?.nodes.map((entry) => entry.node_id)).toEqual(['left', 'right', 'after'])
      expect(stored?.nodes.map((entry) => entry.ordinal)).toEqual([0, 1, 2])
      expect(stored?.native_run_id).toBe('native-run-1')
      expect(stored?.correlation_id).toBe('correlation-1')
      expect(stored?.nodes.map((entry) => entry.native_task_id)).toEqual([
        'task-left',
        'task-right',
        'task-after'
      ])
    } finally {
      db.close()
    }
  })

  it('keeps a node without a resolved session unbound instead of inventing one', () => {
    const db = new OrchestrationDb(':memory:')
    try {
      const repository = new NativeWorkflowExecutionBindingRepository(db)
      repository.insert(
        binding({
          nodes: [
            node('dispatched', 0, 'task-dispatched'),
            node('pending', 1, 'task-pending', false)
          ]
        })
      )

      expect(repository.get('workflow-1')?.nodes).toEqual([
        {
          node_id: 'dispatched',
          ordinal: 0,
          native_task_id: 'task-dispatched',
          execution: {
            target_agent_id: 'agent-1',
            provider: 'grok',
            provider_session_id: 'session-1'
          }
        },
        {
          node_id: 'pending',
          ordinal: 1,
          native_task_id: 'task-pending',
          execution: null
        }
      ])
    } finally {
      db.close()
    }
  })

  it('groups every run by node when listing', () => {
    const db = new OrchestrationDb(':memory:')
    try {
      const repository = new NativeWorkflowExecutionBindingRepository(db)
      repository.insert(binding({ nodes: [node('a', 0, 'task-a'), node('b', 1, 'task-b')] }))
      repository.insert(
        binding({
          workflow_run_id: 'workflow-2',
          native_run_id: 'native-run-2',
          created_at: '2026-09-19T01:00:00.000Z',
          nodes: [node('a', 0, 'task-c')]
        })
      )

      const listed = repository.list()
      expect(listed.map((entry) => entry.workflow_run_id)).toEqual(['workflow-2', 'workflow-1'])
      expect(listed.map((entry) => entry.nodes.length)).toEqual([1, 2])
    } finally {
      db.close()
    }
  })

  it('scopes node ids to a run and native task ids to the whole table', () => {
    const db = new OrchestrationDb(':memory:')
    try {
      const repository = new NativeWorkflowExecutionBindingRepository(db)
      // Why: node ids are run-scoped, so the same id under another run is a different node.
      repository.insert(binding({ nodes: [node('task', 0, 'task-1')] }))
      repository.insert(
        binding({
          workflow_run_id: 'workflow-2',
          native_run_id: 'native-run-2',
          nodes: [node('task', 0, 'task-2')]
        })
      )
      expect(repository.list()).toHaveLength(2)

      expect(() =>
        repository.insert(
          binding({
            workflow_run_id: 'workflow-3',
            native_run_id: 'native-run-3',
            nodes: [node('other', 0, 'task-1')]
          })
        )
      ).toThrow()
    } finally {
      db.close()
    }
  })

  it('refuses a run whose node mapping is empty', () => {
    const db = new OrchestrationDb(':memory:')
    try {
      const repository = new NativeWorkflowExecutionBindingRepository(db)
      expect(() => repository.insert(binding({ nodes: [] }))).toThrow(
        'workflow_native_binding_nodes_missing'
      )
    } finally {
      db.close()
    }
  })

  it('fails closed when a row carries only part of a node session', () => {
    const db = new OrchestrationDb(':memory:')
    try {
      const repository = new NativeWorkflowExecutionBindingRepository(db)
      db.db.exec(`
        INSERT INTO studio_workflow_execution_bindings (
          workflow_run_id, node_id, ordinal, correlation_id, definition_version,
          execution_plan_hash, definition_json, target_agent_id, native_run_id,
          native_task_id, provider, provider_session_id, created_at
        ) VALUES ('workflow-partial', 'task', 0, 'correlation-1', 1, 'sha256:plan', '{}',
          'agent-1', 'native-run-partial', 'task-partial', NULL, NULL,
          '2026-09-19T00:00:00.000Z')
      `)

      expect(() => repository.get('workflow-partial')).toThrow(
        'workflow_native_binding_execution_partial'
      )
    } finally {
      db.close()
    }
  })

  it('binds a node session after the mapping is written and repeats as a no-op', () => {
    const db = new OrchestrationDb(':memory:')
    try {
      const repository = new NativeWorkflowExecutionBindingRepository(db)
      // Why: the run's mapping is written once, while a node's session only exists once
      // that node is dispatched — so the two writes are necessarily separate.
      repository.insert(
        binding({ nodes: [node('first', 0, 'task-1'), node('second', 1, 'task-2', false)] })
      )

      const execution = {
        target_agent_id: 'agent-2',
        provider: 'claude',
        provider_session_id: 'session-2'
      }
      repository.bindNodeExecution({ workflowRunId: 'workflow-1', nodeId: 'second', execution })
      expect(repository.get('workflow-1')?.nodes[1]).toEqual({
        node_id: 'second',
        ordinal: 1,
        native_task_id: 'task-2',
        execution
      })

      // Why idempotent: a replayed or retried drive re-binds the same node to the same
      // session, and that must not be mistaken for the durable row disagreeing.
      expect(() =>
        repository.bindNodeExecution({ workflowRunId: 'workflow-1', nodeId: 'second', execution })
      ).not.toThrow()
      expect(repository.get('workflow-1')?.nodes[1]?.execution).toEqual(execution)
    } finally {
      db.close()
    }
  })

  it('refuses to move a node that is already bound to another session', () => {
    const db = new OrchestrationDb(':memory:')
    try {
      const repository = new NativeWorkflowExecutionBindingRepository(db)
      repository.insert(binding({ nodes: [node('task', 0, 'task-1')] }))

      // The row is already bound to `session-1` by the fixture; a different session means
      // the run and its durable row disagree about which conversation this node is on.
      expect(() =>
        repository.bindNodeExecution({
          workflowRunId: 'workflow-1',
          nodeId: 'task',
          execution: {
            target_agent_id: 'agent-1',
            provider: 'grok',
            provider_session_id: 'session-other'
          }
        })
      ).toThrow('workflow_native_binding_execution_conflict')
      expect(repository.get('workflow-1')?.nodes[0]?.execution?.provider_session_id).toBe(
        'session-1'
      )
    } finally {
      db.close()
    }
  })

  it('refuses to bind a node that the run does not have', () => {
    const db = new OrchestrationDb(':memory:')
    try {
      const repository = new NativeWorkflowExecutionBindingRepository(db)
      repository.insert(binding({ nodes: [node('task', 0, 'task-1', false)] }))

      // Why this is a distinct failure from the conflict: an UPDATE that matches no row
      // would silently drop the node's session, leaving a dispatched node with no
      // durable provider facts for cancellation and restart reconciliation to read.
      expect(() =>
        repository.bindNodeExecution({
          workflowRunId: 'workflow-1',
          nodeId: 'absent',
          execution: {
            target_agent_id: 'agent-1',
            provider: 'grok',
            provider_session_id: 'session-1'
          }
        })
      ).toThrow('workflow_native_binding_node_missing')
      expect(repository.get('workflow-1')?.nodes[0]?.execution).toBeNull()
    } finally {
      db.close()
    }
  })

  it('migrates the single-node shape to one row per node without losing the bound task', () => {
    const db = new OrchestrationDb(':memory:')
    try {
      db.db.exec(LEGACY_DDL)
      db.db.exec(`
        INSERT INTO studio_workflow_execution_bindings (
          workflow_run_id, correlation_id, definition_version, execution_plan_hash,
          definition_json, node_id, target_agent_id, native_run_id, native_task_id,
          provider, provider_session_id, created_at
        ) VALUES ('workflow-legacy', 'correlation-legacy', 3, 'sha256:legacy', '{}', 'task',
          'agent-1', 'native-run-legacy', 'task-legacy', 'grok', 'session-legacy',
          '2026-09-16T05:00:00.000Z')
      `)

      const repository = new NativeWorkflowExecutionBindingRepository(db)
      const migrated = repository.get('workflow-legacy')
      expect(migrated?.definition_version).toBe(3)
      expect(migrated?.nodes).toEqual([
        {
          node_id: 'task',
          ordinal: 0,
          native_task_id: 'task-legacy',
          execution: {
            target_agent_id: 'agent-1',
            provider: 'grok',
            provider_session_id: 'session-legacy'
          }
        }
      ])

      // Why: a leftover legacy table would let a second migration pass resurrect the old shape.
      const tables = db.db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'studio_workflow_execution_bindings%'"
        )
        .all() as { name: string }[]
      expect(tables.map((table) => table.name)).toEqual(['studio_workflow_execution_bindings'])

      // Why: reopening must be a no-op, otherwise every restart would re-run the migration.
      expect(new NativeWorkflowExecutionBindingRepository(db).list()).toHaveLength(1)
    } finally {
      db.close()
    }
  })
})

describe('native Workflow execution binding frozen authority', () => {
  it('round-trips the frozen host and root written with the node session', () => {
    const db = new OrchestrationDb(':memory:')
    try {
      const repository = new NativeWorkflowExecutionBindingRepository(db)
      repository.insert(binding({ nodes: [node('task', 0, 'task-1', false)] }))
      repository.bindNodeExecution({
        workflowRunId: 'workflow-1',
        nodeId: 'task',
        execution: {
          target_agent_id: 'agent-1',
          provider: 'grok',
          provider_session_id: 'session-1',
          execution_host_id: 'local',
          approved_root: '/tmp/ws-root'
        }
      })
      expect(repository.getNodeExecutionAuthority('workflow-1', 'task')).toEqual({
        executionHostId: 'local',
        approvedRoot: '/tmp/ws-root'
      })
      // The node identity carries the same frozen authority for the promotion path.
      expect(repository.getNodeIdentity('workflow-1', 'task')?.authority).toEqual({
        executionHostId: 'local',
        approvedRoot: '/tmp/ws-root'
      })
    } finally {
      db.close()
    }
  })

  it('fills a missing authority on the first write but refuses to change a frozen one', () => {
    const db = new OrchestrationDb(':memory:')
    try {
      const repository = new NativeWorkflowExecutionBindingRepository(db)
      // A review run pins the provider identity at admission with NO authority yet, so the
      // first authority write must be allowed to fill the gap rather than conflict.
      repository.insert(binding({ nodes: [node('task', 0, 'task-1')] }))
      expect(repository.getNodeExecutionAuthority('workflow-1', 'task')).toBeNull()
      const execution = {
        target_agent_id: 'agent-1',
        provider: 'grok',
        provider_session_id: 'session-1',
        execution_host_id: 'local',
        approved_root: '/tmp/ws-root'
      }
      repository.bindNodeExecution({ workflowRunId: 'workflow-1', nodeId: 'task', execution })
      // Exact retry: a no-op.
      expect(() =>
        repository.bindNodeExecution({ workflowRunId: 'workflow-1', nodeId: 'task', execution })
      ).not.toThrow()
      // A widened/replaced root on a re-dispatch must be refused, never applied.
      expect(() =>
        repository.bindNodeExecution({
          workflowRunId: 'workflow-1',
          nodeId: 'task',
          execution: { ...execution, approved_root: '/tmp' }
        })
      ).toThrow('workflow_native_binding_execution_conflict')
      expect(repository.getNodeExecutionAuthority('workflow-1', 'task')?.approvedRoot).toBe(
        '/tmp/ws-root'
      )
    } finally {
      db.close()
    }
  })

  it('keeps the frozen root across a repository rebuild (restart) instead of re-signing it', () => {
    const db = new OrchestrationDb(':memory:')
    try {
      const first = new NativeWorkflowExecutionBindingRepository(db)
      first.insert(binding({ nodes: [node('task', 0, 'task-1', false)] }))
      first.bindNodeExecution({
        workflowRunId: 'workflow-1',
        nodeId: 'task',
        execution: {
          target_agent_id: 'agent-1',
          provider: 'grok',
          provider_session_id: 'session-1',
          execution_host_id: 'local',
          approved_root: '/tmp/ws-root'
        }
      })
      // A fresh repository (same as a process restart) must read the SAME frozen root.
      const rebuilt = new NativeWorkflowExecutionBindingRepository(db)
      expect(rebuilt.getNodeExecutionAuthority('workflow-1', 'task')).toEqual({
        executionHostId: 'local',
        approvedRoot: '/tmp/ws-root'
      })
    } finally {
      db.close()
    }
  })

  it('reports no authority for a row that predates freezing', () => {
    const db = new OrchestrationDb(':memory:')
    try {
      const repository = new NativeWorkflowExecutionBindingRepository(db)
      repository.insert(binding({ nodes: [node('task', 0, 'task-1')] }))
      // The fixture node is provider-bound but carries no frozen authority: it is UNVERIFIABLE,
      // not defaulted, so a caller must treat a null authority as fail-closed.
      expect(repository.getNodeExecutionAuthority('workflow-1', 'task')).toBeNull()
      expect(repository.getNodeIdentity('workflow-1', 'task')?.authority).toBeNull()
    } finally {
      db.close()
    }
  })

  it('fails closed on a half-written authority rather than returning the present half', () => {
    const db = new OrchestrationDb(':memory:')
    try {
      const repository = new NativeWorkflowExecutionBindingRepository(db)
      // Provider-bound row (the fixture binds agent-1/grok/session-1) so composition reaches
      // the authority branch, then only the host is set: a half-written authority is corruption.
      repository.insert(binding({ nodes: [node('task', 0, 'task-1')] }))
      db.db.exec(
        "UPDATE studio_workflow_execution_bindings SET execution_host_id = 'local' " +
          "WHERE workflow_run_id = 'workflow-1'"
      )
      expect(() => repository.get('workflow-1')).toThrow(
        'workflow_native_binding_authority_partial'
      )
    } finally {
      db.close()
    }
  })
})

describe('frozen authority upgrade and identity-only replay', () => {
  it('upgrades an existing multi-node table without signing historical authority', () => {
    const db = new OrchestrationDb(':memory:')
    try {
      db.db.exec(`CREATE TABLE studio_workflow_execution_bindings (
        workflow_run_id TEXT NOT NULL, node_id TEXT NOT NULL, ordinal INTEGER NOT NULL,
        correlation_id TEXT NOT NULL, definition_version INTEGER NOT NULL,
        execution_plan_hash TEXT NOT NULL, definition_json TEXT NOT NULL,
        target_agent_id TEXT, native_run_id TEXT NOT NULL, native_task_id TEXT NOT NULL UNIQUE,
        provider TEXT, provider_session_id TEXT, created_at TEXT NOT NULL,
        PRIMARY KEY (workflow_run_id, node_id)
      );
      INSERT INTO studio_workflow_execution_bindings VALUES (
        'historical', 'task', 0, 'correlation', 1, 'sha256:plan', '{}',
        'agent-1', 'native-history', 'task-history', 'grok', 'session-1', '2026-09-19'
      )`)
      const repository = new NativeWorkflowExecutionBindingRepository(db)
      expect(repository.getNodeIdentity('historical', 'task')?.authority).toBeNull()
      expect(repository.getNodeIdentity('historical', 'task')?.sessionId).toBe('session-1')
      repository.insert(binding())
      expect(repository.get('workflow-1')?.nodes).toHaveLength(1)
      expect(new NativeWorkflowExecutionBindingRepository(db).get('historical')).toEqual(
        repository.get('historical')
      )
    } finally {
      db.close()
    }
  })

  it('preserves a frozen root when the same identity is rebound without authority fields', () => {
    const db = new OrchestrationDb(':memory:')
    try {
      const repository = new NativeWorkflowExecutionBindingRepository(db)
      repository.insert(binding())
      const identity = {
        target_agent_id: 'agent-1',
        provider: 'grok',
        provider_session_id: 'session-1'
      }
      repository.bindNodeExecution({
        workflowRunId: 'workflow-1',
        nodeId: 'task',
        execution: {
          ...identity,
          execution_host_id: 'local',
          approved_root: '/frozen'
        }
      })
      expect(() =>
        repository.bindNodeExecution({
          workflowRunId: 'workflow-1',
          nodeId: 'task',
          execution: identity
        })
      ).not.toThrow()
      expect(repository.getNodeExecutionAuthority('workflow-1', 'task')).toEqual({
        executionHostId: 'local',
        approvedRoot: '/frozen'
      })
    } finally {
      db.close()
    }
  })

  it('refuses a partial authority write before it corrupts the persisted identity', () => {
    const db = new OrchestrationDb(':memory:')
    try {
      const repository = new NativeWorkflowExecutionBindingRepository(db)
      repository.insert(binding())
      expect(() =>
        repository.bindNodeExecution({
          workflowRunId: 'workflow-1',
          nodeId: 'task',
          execution: {
            target_agent_id: 'agent-1',
            provider: 'grok',
            provider_session_id: 'session-1',
            execution_host_id: 'local'
          }
        })
      ).toThrow('workflow_native_binding_authority_partial')
      expect(repository.getNodeExecutionAuthority('workflow-1', 'task')).toBeNull()
    } finally {
      db.close()
    }
  })
})

function binding(
  overrides: Partial<NativeWorkflowExecutionBinding> = {}
): NativeWorkflowExecutionBinding {
  return {
    workflow_run_id: 'workflow-1',
    correlation_id: 'correlation-1',
    definition_version: 1,
    execution_plan_hash: 'sha256:plan',
    definition_json: '{}',
    native_run_id: 'native-run-1',
    created_at: '2026-09-19T00:00:00.000Z',
    nodes: [node('task', 0, 'task-1')],
    ...overrides
  }
}

function node(
  nodeId: string,
  ordinal: number,
  taskId: string,
  bound = true
): NativeWorkflowExecutionNodeBinding {
  return {
    node_id: nodeId,
    ordinal,
    native_task_id: taskId,
    execution: bound
      ? { target_agent_id: 'agent-1', provider: 'grok', provider_session_id: 'session-1' }
      : null
  }
}
