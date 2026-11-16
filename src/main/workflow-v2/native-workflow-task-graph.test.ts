import { describe, expect, it } from 'vitest'

import type {
  JsonValue,
  WorkflowDefinitionV2,
  WorkflowEdgeDefinitionV2,
  WorkflowExecutionPlan,
  WorkflowNodeDefinitionV2
} from '../../shared/agent-studio/workflow-v2-types'
import { OrchestrationDb } from '../runtime/orchestration/db'
import { isWorkerDispatchableSpec } from '../runtime/orchestration/worker-dispatch-eligibility'
import { createBuiltinWorkflowNodeRegistry } from './workflow-node-registry'
import { WorkflowV2Compiler } from './workflow-v2-compiler'
import { adaptWorkflowV2ToV1 } from './workflow-v2-runtime-adapter'
import { approvalTaskSpec } from './native-workflow-approval'
import {
  fanInTaskSpec,
  materializeNativeWorkflowTaskGraph,
  planNativeWorkflowTaskGraph,
  requireMaterializedTaskId
} from './native-workflow-task-graph'

const NOW = '2026-09-18T04:00:00.000Z'
const WORKSPACE = 'global-floating-terminal'
const AGENT = 'agent-1'

describe('planNativeWorkflowTaskGraph', () => {
  it('orders nodes by the compiled plan and wires deps as native task ids', () => {
    const { definition, plan } = compile(
      [start(), agentTask('prep'), agentTask('analyze'), agentTask('report'), end()],
      [
        edge('start', 'output', 'prep', 'input'),
        edge('prep', 'result', 'analyze', 'input'),
        edge('analyze', 'result', 'report', 'input'),
        edge('report', 'result', 'end', 'input')
      ]
    )

    const graph = planNativeWorkflowTaskGraph(adaptWorkflowV2ToV1(definition, plan), plan)
    expect(graph.nodes.map((node) => node.nodeId)).toEqual(['prep', 'analyze', 'report'])
    expect(graph.nodes.map((node) => node.dependsOn)).toEqual([[], ['prep'], ['analyze']])

    const db = new OrchestrationDb(':memory:')
    try {
      const run = db.createRun({
        objective: 'graph',
        coordinatorHandle: 'graph',
        coordinatorPaneKey: 'graph'
      })
      const materialized = materializeNativeWorkflowTaskGraph(db, run.id, graph)

      expect(materialized.tasks.map((task) => task.task_title)).toEqual([
        'prep',
        'analyze',
        'report'
      ])
      // Only the root is runnable; upstream promotes the rest as their deps complete.
      expect(materialized.tasks.map((task) => task.status)).toEqual(['ready', 'pending', 'pending'])
      expect(dependencyTitles(db, materialized.taskIdByNodeId, 'analyze')).toEqual(['prep'])
      expect(dependencyTitles(db, materialized.taskIdByNodeId, 'report')).toEqual(['analyze'])
    } finally {
      db.close()
    }
  })

  it('carries the implicit node_output dependency so a task waits on both parents', () => {
    // `gather` has one explicit edge (from `fetch`) and one implicit reference to `seed`,
    // which only the adapter's dependency derivation knows about.
    const { definition, plan } = compile(
      [
        start(),
        agentTask('seed'),
        agentTask('fetch'),
        agentTask('gather', { upstream: seedOutput() }),
        end()
      ],
      [
        edge('start', 'output', 'seed', 'input'),
        edge('seed', 'result', 'fetch', 'input'),
        edge('fetch', 'result', 'gather', 'input'),
        edge('gather', 'result', 'end', 'input')
      ]
    )

    const graph = planNativeWorkflowTaskGraph(adaptWorkflowV2ToV1(definition, plan), plan)
    const gather = graph.nodes.find((node) => node.nodeId === 'gather')
    expect(gather?.dependsOn).toEqual(['fetch', 'seed'])

    const db = new OrchestrationDb(':memory:')
    try {
      const run = db.createRun({
        objective: 'graph',
        coordinatorHandle: 'graph',
        coordinatorPaneKey: 'graph'
      })
      const materialized = materializeNativeWorkflowTaskGraph(db, run.id, graph)
      const gatherTaskId = taskId(materialized.taskIdByNodeId, 'gather')
      expect(dependencyTitles(db, materialized.taskIdByNodeId, 'gather')).toEqual(['fetch', 'seed'])

      // Fan-in is upstream's `tasks.deps` contract: one parent is not enough.
      db.updateTaskStatus(taskId(materialized.taskIdByNodeId, 'fetch'), 'completed')
      expect(db.getTask(gatherTaskId)?.status).toBe('pending')

      db.updateTaskStatus(taskId(materialized.taskIdByNodeId, 'seed'), 'completed')
      expect(db.getTask(gatherTaskId)?.status).toBe('ready')
    } finally {
      db.close()
    }
  })

  it('maps an approval node onto a native task that carries its question', () => {
    const approval = compile(
      [
        start(),
        {
          id: 'gate',
          type: 'approval',
          typeVersion: 1,
          title: 'gate',
          config: { prompt: 'Approve?' }
        },
        end()
      ],
      [edge('start', 'output', 'gate', 'input'), edge('gate', 'approved', 'end', 'input')]
    )
    const graph = planNativeWorkflowTaskGraph(
      adaptWorkflowV2ToV1(approval.definition, approval.plan),
      approval.plan
    )
    expect(graph.nodes.map((node) => `${node.kind}:${node.nodeId}`)).toEqual(['approval:gate'])

    const db = new OrchestrationDb(':memory:')
    try {
      const run = db.createRun({
        objective: 'approval',
        coordinatorHandle: 'approval',
        coordinatorPaneKey: 'approval'
      })
      const materialized = materializeNativeWorkflowTaskGraph(db, run.id, graph)
      const gateTaskId = taskId(materialized.taskIdByNodeId, 'gate')

      // Why the spec carries the question: the Task row is the only durable copy of what the
      // gate will ask, and the driver verifies it before opening one.
      expect(materialized.tasks.map((task) => task.spec)).toEqual(['approval:Approve?'])
      // An approval task is never dispatched, so `ready` is its dispatchable state, not a turn.
      expect(db.getTask(gateTaskId)?.status).toBe('ready')
    } finally {
      db.close()
    }
  })

  it('refuses an approval node whose question is missing', () => {
    const approval = compile(
      [
        start(),
        {
          id: 'gate',
          type: 'approval',
          typeVersion: 1,
          title: 'gate',
          config: { prompt: 'Approve?' }
        },
        end()
      ],
      [edge('start', 'output', 'gate', 'input'), edge('gate', 'approved', 'end', 'input')]
    )
    const adapted = adaptWorkflowV2ToV1(approval.definition, approval.plan)
    // The adapter requires a prompt, so the dropped field stands in for a corrupted persisted
    // definition: the mapping layer must refuse it rather than materialize an empty question.
    const stripped = {
      ...adapted,
      nodes: adapted.nodes.map((node) => ({
        id: node.id,
        kind: node.kind,
        title: node.title,
        dependsOn: [...node.dependsOn]
      }))
    }
    expect(() => planNativeWorkflowTaskGraph(stripped, approval.plan)).toThrow(
      'workflow_native_task_graph_approval_prompt_required'
    )
  })

  it('gates a fan-in task on all inputs and keeps downstream deps on it', () => {
    const { definition, plan } = compile(
      [
        start(),
        agentTask('left'),
        agentTask('right'),
        fanInNode('merge', 'left', 'right'),
        agentTask('after'),
        end()
      ],
      [
        edge('start', 'output', 'left', 'input'),
        edge('start', 'output', 'right', 'input'),
        edge('left', 'result', 'merge', 'input'),
        edge('right', 'result', 'merge', 'input'),
        edge('merge', 'result', 'after', 'input'),
        edge('after', 'result', 'end', 'input')
      ]
    )

    const graph = planNativeWorkflowTaskGraph(adaptWorkflowV2ToV1(definition, plan), plan)
    expect(graph.nodes.map((node) => `${node.kind}:${node.nodeId}`)).toEqual([
      'task:left',
      'task:right',
      'fan_in:merge',
      'task:after'
    ])
    expect(graph.nodes.find((node) => node.nodeId === 'merge')?.dependsOn).toEqual([
      'left',
      'right'
    ])
    expect(graph.nodes.find((node) => node.nodeId === 'after')?.dependsOn).toEqual(['merge'])

    const db = new OrchestrationDb(':memory:')
    try {
      const run = db.createRun({
        objective: 'graph',
        coordinatorHandle: 'graph',
        coordinatorPaneKey: 'graph'
      })
      const materialized = materializeNativeWorkflowTaskGraph(db, run.id, graph)
      const mergeTaskId = taskId(materialized.taskIdByNodeId, 'merge')

      // The fan-in task carries the aggregation contract instead of a prompt.
      expect(materialized.tasks.map((task) => task.spec)).toEqual([
        'Run left',
        'Run right',
        'fan_in:object:all',
        'Run after'
      ])
      // Upstream `promoteReadyTasks` is the fan-in gate: one input is not enough.
      db.updateTaskStatus(taskId(materialized.taskIdByNodeId, 'left'), 'completed')
      expect(db.getTask(mergeTaskId)?.status).toBe('pending')
      db.updateTaskStatus(taskId(materialized.taskIdByNodeId, 'right'), 'completed')
      expect(db.getTask(mergeTaskId)?.status).toBe('ready')

      // Aggregation has not run, so its consumer still waits on the fan-in task itself.
      expect(db.getTask(taskId(materialized.taskIdByNodeId, 'after'))?.status).toBe('pending')
      expect(dependencyTitles(db, materialized.taskIdByNodeId, 'after')).toEqual(['merge'])
    } finally {
      db.close()
    }
  })

  it('keeps every non-task spec outside the coordinator worker-dispatch sweep', () => {
    // The orchestration coordinator skips specs its sweep must not dispatch. This pins the
    // spec builders to that predicate: if a future spec format stops being recognized as
    // non-dispatchable, the coordinator would start handing workflow Tasks to worker terminals.
    expect(
      isWorkerDispatchableSpec(fanInTaskSpec({ inputs: {}, mode: 'object', require: 'all' }))
    ).toBe(false)
    expect(isWorkerDispatchableSpec(approvalTaskSpec('Ship the release?'))).toBe(false)
    expect(isWorkerDispatchableSpec('Run left')).toBe(true)
  })

  it('rejects a definition node the plan does not describe', () => {
    const { definition, plan } = compile(
      [start(), agentTask('prep'), agentTask('analyze'), end()],
      [
        edge('start', 'output', 'prep', 'input'),
        edge('prep', 'result', 'analyze', 'input'),
        edge('analyze', 'result', 'end', 'input')
      ]
    )
    const truncated = {
      ...plan,
      nodes: plan.nodes.filter((node) => node.id !== 'analyze')
    } as WorkflowExecutionPlan

    expect(() =>
      planNativeWorkflowTaskGraph(adaptWorkflowV2ToV1(definition, plan), truncated)
    ).toThrow('workflow_native_task_graph_plan_node_missing')
  })

  it('rejects a graph whose order would create a dependency after its dependent', () => {
    const { definition, plan } = compile(
      [start(), agentTask('prep'), agentTask('analyze'), end()],
      [
        edge('start', 'output', 'prep', 'input'),
        edge('prep', 'result', 'analyze', 'input'),
        edge('analyze', 'result', 'end', 'input')
      ]
    )
    // Why: `createTask` would otherwise fail mid-loop and leave a half-written run,
    // so the ordering invariant is asserted before any row is written.
    const swapped = {
      ...plan,
      nodes: plan.nodes.map((node) =>
        node.id === 'prep'
          ? { ...node, order: 2 }
          : node.id === 'analyze'
            ? { ...node, order: 1 }
            : node
      )
    } as WorkflowExecutionPlan

    expect(() =>
      planNativeWorkflowTaskGraph(adaptWorkflowV2ToV1(definition, plan), swapped)
    ).toThrow('workflow_native_task_graph_dependency_order_violated')
  })

  it('refuses a node the materialization never wrote a task row for', () => {
    const { definition, plan } = compile(
      [start(), agentTask('prep'), end()],
      [edge('start', 'output', 'prep', 'input'), edge('prep', 'result', 'end', 'input')]
    )
    const graph = planNativeWorkflowTaskGraph(adaptWorkflowV2ToV1(definition, plan), plan)
    const db = new OrchestrationDb(':memory:')
    try {
      const run = db.createRun({
        objective: 'graph',
        coordinatorHandle: 'graph',
        coordinatorPaneKey: 'graph'
      })
      const materialized = materializeNativeWorkflowTaskGraph(db, run.id, graph)

      expect(requireMaterializedTaskId(materialized.taskIdByNodeId, 'prep')).toBe(
        taskId(materialized.taskIdByNodeId, 'prep')
      )
      // Why: the mapping is the only durable record of which Task carries which node, so a
      // caller that looks up a node it does not contain must fail loudly instead of
      // dispatching against `undefined`.
      expect(() => requireMaterializedTaskId(materialized.taskIdByNodeId, 'absent')).toThrow(
        'workflow_native_task_graph_task_unmaterialized'
      )
    } finally {
      db.close()
    }
  })
})

function taskId(taskIdByNodeId: ReadonlyMap<string, string>, nodeId: string): string {
  const id = taskIdByNodeId.get(nodeId)
  if (!id) {
    throw new Error(`unmapped node ${nodeId}`)
  }
  return id
}

function dependencyTitles(
  db: OrchestrationDb,
  taskIdByNodeId: ReadonlyMap<string, string>,
  nodeId: string
): string[] {
  const task = db.getTask(taskId(taskIdByNodeId, nodeId))
  return (JSON.parse(task?.deps ?? '[]') as string[]).map(
    (depId) => db.getTask(depId)?.task_title ?? depId
  )
}

function compile(
  nodes: WorkflowNodeDefinitionV2[],
  edges: WorkflowEdgeDefinitionV2[]
): { definition: WorkflowDefinitionV2; plan: WorkflowExecutionPlan } {
  const definition: WorkflowDefinitionV2 = {
    schemaVersion: 2,
    workflowId: 'workflow-native-graph',
    version: 1,
    lifecycle: 'published',
    title: 'Native task graph',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    nodes,
    edges,
    createdAt: NOW,
    updatedAt: NOW
  }
  const plan = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry()).compile(definition)
  return { definition, plan }
}

function start(): WorkflowNodeDefinitionV2 {
  return { id: 'start', type: 'start', typeVersion: 1, title: 'start', config: {} }
}

function end(): WorkflowNodeDefinitionV2 {
  return { id: 'end', type: 'end', typeVersion: 1, title: 'end', config: {} }
}

function agentTask(id: string, bindings: Record<string, JsonValue> = {}): WorkflowNodeDefinitionV2 {
  return {
    id,
    type: 'agent_task',
    typeVersion: 1,
    title: id,
    config: {
      target: { mode: 'fixed_agent', agentId: AGENT },
      promptTemplate: `Run ${id}`,
      bindings,
      output: { mode: 'reply_ref' },
      retryPolicy: { maxAttempts: 1, backoff: 'none' },
      legacyWorkspaceId: WORKSPACE
    }
  }
}

function fanInNode(id: string, left: string, right: string): WorkflowNodeDefinitionV2 {
  return {
    id,
    type: 'fan_in',
    typeVersion: 1,
    title: id,
    config: {
      inputs: {
        left: { kind: 'node_output', nodeId: left, port: 'result' },
        right: { kind: 'node_output', nodeId: right, port: 'result' }
      },
      mode: 'object',
      require: 'all'
    }
  }
}

function seedOutput(): JsonValue {
  return { kind: 'node_output', nodeId: 'seed', port: 'result' }
}

function edge(
  source: string,
  sourcePort: string,
  target: string,
  targetPort: string
): WorkflowEdgeDefinitionV2 {
  return {
    id: `${source}:${sourcePort}->${target}:${targetPort}`,
    source: { nodeId: source, port: sourcePort },
    target: { nodeId: target, port: targetPort }
  }
}
