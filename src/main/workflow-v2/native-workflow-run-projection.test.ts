import { describe, expect, it } from 'vitest'

import { ValueRefSchema, type ValueRef } from '../../shared/agent-studio/collaboration-kernel-types'
import type {
  WorkflowDefinitionV2,
  WorkflowEdgeDefinitionV2,
  WorkflowNodeDefinitionV2
} from '../../shared/agent-studio/workflow-v2-types'
import { NESTED_WORKER_MAX_DEPTH_DEFAULT } from '../../shared/nested-worker-depth'
import { OrchestrationDb } from '../runtime/orchestration/db'
import { createBuiltinWorkflowNodeRegistry } from './workflow-node-registry'
import { WorkflowV2Compiler } from './workflow-v2-compiler'
import { adaptWorkflowV2ToV1 } from './workflow-v2-runtime-adapter'
import {
  materializeNativeWorkflowTaskGraph,
  planNativeWorkflowTaskGraph
} from './native-workflow-task-graph'
import {
  projectNativeWorkflowNodeRuns,
  type NativeWorkflowNodeTask
} from './native-workflow-run-projection'

const NOW = '2026-09-19T04:00:00.000Z'
const WORKSPACE = 'global-floating-terminal'
const AGENT = 'agent-1'
const PLAN_HASH = `sha256:${'0'.repeat(64)}`

describe('projectNativeWorkflowNodeRuns', () => {
  it('projects every materialized node in graph order', () => {
    const harness = nativeRun(
      [start(), agentTask('prep'), agentTask('analyze'), agentTask('report'), end()],
      [
        edge('start', 'output', 'prep', 'input'),
        edge('prep', 'result', 'analyze', 'input'),
        edge('analyze', 'result', 'report', 'input'),
        edge('report', 'result', 'end', 'input')
      ]
    )

    try {
      const run = project(harness)
      expect(run.status).toBe('queued')
      expect(run.nodes.map((node) => `${node.kind}:${node.nodeId}:${node.status}`)).toEqual([
        'task:prep:queued',
        'task:analyze:queued',
        'task:report:queued'
      ])
      // Each node keeps its own native identity; the run carries the definition version.
      expect(run.nodes.map((node) => node.taskId)).toEqual([
        taskIdOf(harness, 'prep'),
        taskIdOf(harness, 'analyze'),
        taskIdOf(harness, 'report')
      ])
      expect(run.definitionVersion).toBe(1)
      expect(run.executionPlanHash).toBe(PLAN_HASH)
      expect(run.executionAuthority).toBe('native_orchestration')
    } finally {
      harness.db.close()
    }
  })

  it('projects a dispatch only while it belongs to the task current run', () => {
    const harness = nativeRun(
      [start(), agentTask('prep'), end()],
      [edge('start', 'output', 'prep', 'input'), edge('prep', 'result', 'end', 'input')]
    )

    try {
      const taskId = taskIdOf(harness, 'prep')
      const dispatch = harness.db.createDispatchContext({
        taskId,
        assigneeHandle: 'provider:codex:session-1',
        creator: { kind: 'system' },
        maxDepth: NESTED_WORKER_MAX_DEPTH_DEFAULT
      })
      const node = () => project(harness).nodes.find((entry) => entry.nodeId === 'prep')
      expect(node()?.dispatchId).toBe(dispatch.id)

      const otherRun = harness.db.createRun({
        objective: 'other-run',
        coordinatorHandle: 'other-run',
        coordinatorPaneKey: 'other-run'
      })
      harness.db.db.prepare('UPDATE tasks SET run_id = ? WHERE id = ?').run(otherRun.id, taskId)

      expect(node()?.dispatchId).toBeUndefined()
    } finally {
      harness.db.close()
    }
  })

  it('propagates a failed node to the run while its siblings are still queued', () => {
    const harness = nativeRun(
      [start(), agentTask('prep'), agentTask('analyze'), agentTask('report'), end()],
      [
        edge('start', 'output', 'prep', 'input'),
        edge('prep', 'result', 'analyze', 'input'),
        edge('analyze', 'result', 'report', 'input'),
        edge('report', 'result', 'end', 'input')
      ]
    )

    try {
      harness.db.updateTaskStatus(taskIdOf(harness, 'prep'), 'completed')
      harness.db.updateTaskStatus(
        taskIdOf(harness, 'analyze'),
        'failed',
        'provider_terminal_failure'
      )

      const run = project(harness)
      expect(run.nodes.map((node) => node.status)).toEqual(['completed', 'failed', 'queued'])
      // Why: no node downstream of a failed dependency can ever become ready, so the
      // run must not stay 'running' just because a sibling is still outstanding.
      expect(run.status).toBe('failed')
      expect(run.nodes[1]?.failureReason).toBe('provider_terminal_failure')
    } finally {
      harness.db.close()
    }
  })

  it('reports completed only once every node is completed', () => {
    const harness = nativeRun(
      [start(), agentTask('prep'), agentTask('analyze'), end()],
      [
        edge('start', 'output', 'prep', 'input'),
        edge('prep', 'result', 'analyze', 'input'),
        edge('analyze', 'result', 'end', 'input')
      ]
    )

    try {
      harness.db.updateTaskStatus(taskIdOf(harness, 'prep'), 'completed')
      expect(project(harness).status).toBe('queued')

      harness.db.updateTaskStatus(taskIdOf(harness, 'analyze'), 'completed')
      expect(project(harness).status).toBe('completed')
    } finally {
      harness.db.close()
    }
  })

  it('keeps a fan-in node as fan_in and exposes its aggregate to consumers', () => {
    const harness = nativeRun(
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

    try {
      harness.db.updateTaskStatus(taskIdOf(harness, 'left'), 'completed')
      harness.db.updateTaskStatus(taskIdOf(harness, 'right'), 'completed')
      // The aggregation executor writes the ValueRef into the fan-in task's own result.
      harness.db.updateTaskStatus(
        taskIdOf(harness, 'merge'),
        'completed',
        JSON.stringify({ valueRefs: [aggregate()] })
      )

      const run = project(harness)
      expect(run.nodes.map((node) => node.kind)).toEqual(['task', 'task', 'fan_in', 'task'])
      const merge = run.nodes.find((node) => node.nodeId === 'merge')
      // A consumer's `node_output` binding reads `valueRefs` off a completed source node.
      expect(merge).toMatchObject({ kind: 'fan_in', status: 'completed' })
      expect(merge?.valueRefs?.[0]?.value).toEqual({ left: 'L', right: 'R' })
      // The consumer has not run yet, so the run itself is still not complete.
      expect(run.status).toBe('queued')
    } finally {
      harness.db.close()
    }
  })

  it('surfaces a blocked node reason the way legacy does', () => {
    const harness = nativeRun(
      [start(), agentTask('left'), agentTask('right'), fanInNode('merge', 'left', 'right'), end()],
      [
        edge('start', 'output', 'left', 'input'),
        edge('start', 'output', 'right', 'input'),
        edge('left', 'result', 'merge', 'input'),
        edge('right', 'result', 'merge', 'input'),
        edge('merge', 'result', 'end', 'input')
      ]
    )

    try {
      harness.db.updateTaskStatus(taskIdOf(harness, 'left'), 'completed')
      harness.db.updateTaskStatus(taskIdOf(harness, 'right'), 'completed')
      harness.db.updateTaskStatus(
        taskIdOf(harness, 'merge'),
        'blocked',
        'fan_in_materialization_failed:workflow_node_output_empty'
      )

      const run = project(harness)
      // Why: `blocked` is terminal for this node's own dispatch, so the stored reason is
      // the only record of why. Legacy persists `failureReason` for blocked nodes too.
      expect(run.nodes.find((node) => node.nodeId === 'merge')).toMatchObject({
        kind: 'fan_in',
        status: 'blocked',
        failureReason: 'fan_in_materialization_failed:workflow_node_output_empty'
      })
      expect(run.status).toBe('blocked')
    } finally {
      harness.db.close()
    }
  })

  it('refuses a node that the persisted definition does not describe', () => {
    const harness = nativeRun(
      [start(), agentTask('prep'), end()],
      [edge('start', 'output', 'prep', 'input'), edge('prep', 'result', 'end', 'input')]
    )

    try {
      expect(() =>
        projectNativeWorkflowNodeRuns(harness.db, {
          workflowRunId: 'workflow-run-1',
          correlationId: 'workflow-correlation-1',
          definitionVersion: 1,
          executionPlanHash: PLAN_HASH,
          definition: harness.definition,
          nodes: [{ nodeId: 'ghost', taskId: taskIdOf(harness, 'prep') }]
        })
      ).toThrow('workflow_native_run_node_not_in_definition')
    } finally {
      harness.db.close()
    }
  })

  it('refuses a persisted definition that no longer validates', () => {
    const harness = nativeRun(
      [start(), agentTask('prep'), end()],
      [edge('start', 'output', 'prep', 'input'), edge('prep', 'result', 'end', 'input')]
    )

    try {
      const attempt = () =>
        projectNativeWorkflowNodeRuns(harness.db, {
          workflowRunId: 'workflow-run-1',
          correlationId: 'workflow-correlation-1',
          definitionVersion: 1,
          executionPlanHash: PLAN_HASH,
          definition: { schemaVersion: 1, workflowId: 'x', title: 'x', nodes: [] },
          nodes: [{ nodeId: 'prep', taskId: taskIdOf(harness, 'prep') }]
        })
      expect(attempt).toThrow()
      // Without validating the persisted JSON this would surface as our own node-missing code.
      expect(attempt).not.toThrow('workflow_native_run_node_not_in_definition')
    } finally {
      harness.db.close()
    }
  })
})

function aggregate(): ValueRef {
  return ValueRefSchema.parse({
    schemaVersion: 1,
    refId: 'fanin_merge_1',
    kind: 'inline_json',
    scope: { kind: 'workflow', id: 'workflow-run-1' },
    schemaId: 'workflow.fan-in.object.v1',
    value: { left: 'L', right: 'R' }
  })
}

type NativeRunHarness = {
  db: OrchestrationDb
  definition: unknown
  nodeTasks: NativeWorkflowNodeTask[]
  taskIdByNodeId: ReadonlyMap<string, string>
}

function project(harness: NativeRunHarness) {
  return projectNativeWorkflowNodeRuns(harness.db, {
    workflowRunId: 'workflow-run-1',
    correlationId: 'workflow-correlation-1',
    definitionVersion: 1,
    executionPlanHash: PLAN_HASH,
    definition: harness.definition,
    nodes: harness.nodeTasks
  })
}

function taskIdOf(harness: NativeRunHarness, nodeId: string): string {
  const taskId = harness.taskIdByNodeId.get(nodeId)
  if (!taskId) {
    throw new Error(`unmapped node ${nodeId}`)
  }
  return taskId
}

function nativeRun(
  nodes: WorkflowNodeDefinitionV2[],
  edges: WorkflowEdgeDefinitionV2[]
): NativeRunHarness {
  const definitionV2: WorkflowDefinitionV2 = {
    schemaVersion: 2,
    workflowId: 'workflow-native-projection',
    version: 1,
    lifecycle: 'published',
    title: 'Native projection',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    nodes,
    edges,
    createdAt: NOW,
    updatedAt: NOW
  }
  const plan = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry()).compile(definitionV2)
  const definition = adaptWorkflowV2ToV1(definitionV2, plan)
  const graph = planNativeWorkflowTaskGraph(definition, plan)
  const db = new OrchestrationDb(':memory:')
  const run = db.createRun({
    objective: 'graph',
    coordinatorHandle: 'graph',
    coordinatorPaneKey: 'graph'
  })
  const materialized = materializeNativeWorkflowTaskGraph(db, run.id, graph)
  const nodeTasks = graph.nodes.map((node): NativeWorkflowNodeTask => {
    const taskId = materialized.taskIdByNodeId.get(node.nodeId)
    if (!taskId) {
      throw new Error(`unmapped node ${node.nodeId}`)
    }
    return { nodeId: node.nodeId, taskId }
  })
  return { db, definition, taskIdByNodeId: materialized.taskIdByNodeId, nodeTasks }
}

function start(): WorkflowNodeDefinitionV2 {
  return { id: 'start', type: 'start', typeVersion: 1, title: 'start', config: {} }
}

function end(): WorkflowNodeDefinitionV2 {
  return { id: 'end', type: 'end', typeVersion: 1, title: 'end', config: {} }
}

function agentTask(id: string): WorkflowNodeDefinitionV2 {
  return {
    id,
    type: 'agent_task',
    typeVersion: 1,
    title: id,
    config: {
      target: { mode: 'fixed_agent', agentId: AGENT },
      promptTemplate: `Run ${id}`,
      bindings: {},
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
