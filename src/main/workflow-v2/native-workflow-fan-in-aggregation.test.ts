import { describe, expect, it } from 'vitest'

import type { ResultRef, ValueRef } from '../../shared/agent-studio/collaboration-kernel-types'
import type {
  JsonValue,
  WorkflowDefinitionV2,
  WorkflowEdgeDefinitionV2,
  WorkflowNodeDefinitionV2
} from '../../shared/agent-studio/workflow-v2-types'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { OrchestrationDb } from '../runtime/orchestration/db'
import { WorkflowDataPlane } from '../workflow/workflow-data-plane'
import { workflowOutputRefId } from '../workflow/workflow-data-plane-utils'
import { adaptWorkflowV2ToV1 } from './workflow-v2-runtime-adapter'
import { createBuiltinWorkflowNodeRegistry } from './workflow-node-registry'
import { WorkflowV2Compiler } from './workflow-v2-compiler'
import {
  materializeNativeWorkflowTaskGraph,
  planNativeWorkflowTaskGraph
} from './native-workflow-task-graph'
import { NativeWorkflowExecutionBindingRepository } from './native-workflow-execution-binding-repository'
import { projectNativeWorkflowRun } from './native-workflow-run-projection'
import { settleReadyNativeWorkflowFanInTasks } from './native-workflow-fan-in-aggregation'

const NOW = '2026-09-19T12:00:00.000Z'
const WORKSPACE = 'global-floating-terminal'
const AGENT = 'agent-1'
const RUN_ID = 'workflow-native-fan-in'

describe('settleReadyNativeWorkflowFanInTasks', () => {
  it('aggregates a ready fan-in Task and opens its consumer gate', async () => {
    const harness = createHarness()

    try {
      // Upstream `promoteReadyTasks` already made the fan-in Task ready; that state is
      // exactly what this sweep exists for.
      harness.complete('left', inlineValue('left', 'alpha'))
      harness.complete('right', inlineValue('right', 'beta'))

      const settlement = await harness.settle()

      expect(settlement.outcomes).toEqual([
        { taskId: harness.taskId('merge'), status: 'completed' }
      ])
      expect(harness.result('merge')).toEqual({
        resultRefs: [
          expect.objectContaining({ refId: 'result:left' }),
          expect.objectContaining({ refId: 'result:right' })
        ],
        artifactRefs: [],
        valueRefs: [
          {
            schemaVersion: 1,
            refId: expect.stringMatching(/^workflow-output:/),
            kind: 'inline_json',
            scope: { kind: 'workflow', id: RUN_ID },
            schemaId: 'workflow.fan-in.object.v1',
            value: { left: 'alpha', right: 'beta' }
          }
        ]
      })

      // The aggregate is the node's result port, and no provider turn was involved.
      expect(harness.projection().nodes.find((node) => node.nodeId === 'merge')).toMatchObject({
        status: 'completed',
        attempts: 0,
        valueRefs: [{ value: { left: 'alpha', right: 'beta' } }]
      })
      expect(harness.task('after').status).toBe('ready')
    } finally {
      harness.close()
    }
  })

  it('carries dependency references without leaking them into the aggregate', async () => {
    const harness = createHarness()

    try {
      // `left` also holds a result ref, which `resolveNodeValues` never needs because
      // Both provider-backed outputs carry result refs; fan-in must keep these
      // references separate from the aggregate value.
      harness.complete('left', inlineValue('left', 'alpha'), providerResultRef('left'))
      harness.complete('right', inlineValue('right', 'beta'))

      await harness.settle()

      const stored = harness.result('merge')
      expect(stored.valueRefs).toEqual([
        expect.objectContaining({ schemaId: 'workflow.fan-in.object.v1' })
      ])
      expect(stored.resultRefs).toEqual([
        expect.objectContaining({ refId: 'result:left' }),
        expect.objectContaining({ refId: 'result:right' })
      ])
      expect(stored.artifactRefs).toEqual([])
      expect(harness.projection().nodes.find((node) => node.nodeId === 'merge')).toMatchObject({
        resultRefs: [{ refId: 'result:left' }, { refId: 'result:right' }],
        valueRefs: [{ value: { left: 'alpha', right: 'beta' } }]
      })
    } finally {
      harness.close()
    }
  })

  it('blocks the fan-in Task with the legacy reason when an input has no materialized value', async () => {
    const harness = createHarness()

    try {
      harness.complete('left', inlineValue('left', 'alpha'))
      // A completed dependency with no reference at all is the data plane's own
      // `workflow_node_output_empty`, not a native-path invention.
      harness.complete('right')

      const settlement = await harness.settle()

      expect(settlement.outcomes).toEqual([
        {
          taskId: harness.taskId('merge'),
          status: 'blocked',
          reason: 'fan_in_materialization_failed:workflow_node_output_empty'
        }
      ])
      expect(harness.task('merge').status).toBe('blocked')
      expect(harness.projection().nodes.find((node) => node.nodeId === 'merge')).toMatchObject({
        status: 'blocked',
        failureReason: 'fan_in_materialization_failed:workflow_node_output_empty'
      })
      // A blocked aggregation must not open the consumer's gate.
      expect(harness.task('after').status).toBe('pending')
    } finally {
      harness.close()
    }
  })

  it('blocks rather than skipping when no aggregation owner is composed', async () => {
    const harness = createHarness()

    try {
      harness.complete('left', inlineValue('left', 'alpha'))
      harness.complete('right', inlineValue('right', 'beta'))

      const settlement = await settleReadyNativeWorkflowFanInTasks({
        db: harness.db,
        workflowRunId: RUN_ID
      })

      // Why: leaving the Task `ready` would hand it to whatever consumes the ready set
      // next. A durable block is the fail-closed answer, and it names the fault.
      expect(settlement.outcomes).toEqual([
        {
          taskId: harness.taskId('merge'),
          status: 'blocked',
          reason: 'workflow_native_fan_in_data_plane_unavailable'
        }
      ])
      expect(harness.task('merge').status).toBe('blocked')
    } finally {
      harness.close()
    }
  })

  it('leaves a pending fan-in Task alone and closes the ready window once settled', async () => {
    const harness = createHarness()

    try {
      harness.complete('left', inlineValue('left', 'alpha'))

      // One input short: the Task is `pending`, not `ready`, and `pending` projects as
      // `queued`, so only the native Task can tell the two apart.
      expect(harness.task('merge').status).toBe('pending')
      await expect(harness.settle()).resolves.toEqual({ outcomes: [] })
      expect(harness.task('merge').status).toBe('pending')

      harness.complete('right', inlineValue('right', 'beta'))
      // Why this exact query: it is the legacy dispatcher's own ready lookup, with no
      // run filter, so it is the surface a ready fan-in Task would be stolen from.
      expect(harness.legacyReadyQuery()).toContain(harness.taskId('merge'))

      await harness.settle()

      expect(harness.task('merge').status).toBe('completed')
      expect(harness.legacyReadyQuery()).not.toContain(harness.taskId('merge'))
      expect(harness.dispatchCount('merge')).toBe(0)
      expect(harness.workerDispatchCount()).toBe(0)
    } finally {
      harness.close()
    }
  })

  it('is idempotent and scopes the sweep to the requested run', async () => {
    const harness = createHarness()

    try {
      harness.complete('left', inlineValue('left', 'alpha'))
      harness.complete('right', inlineValue('right', 'beta'))

      const first = await harness.settle()
      const second = await harness.settle()

      expect(first.outcomes).toHaveLength(1)
      // A settled Task is no longer `ready`, so a second sweep has nothing to do.
      expect(second).toEqual({ outcomes: [] })

      const other = createHarness({ workflowRunId: `${RUN_ID}-other` })
      try {
        other.complete('left', inlineValue('left', 'gamma'))
        other.complete('right', inlineValue('right', 'delta'))

        const scoped = await settleReadyNativeWorkflowFanInTasks({
          db: other.db,
          workflowDataPlane: other.dataPlane,
          workflowRunId: RUN_ID
        })

        // The scoped sweep may only touch the run it was asked about.
        expect(scoped.outcomes).toEqual([])
        expect(other.task('merge').status).toBe('ready')
      } finally {
        other.close()
      }
    } finally {
      harness.close()
    }
  })

  it('blocks a binding row that points at a Task without the node aggregation contract', async () => {
    const harness = createHarness()

    try {
      harness.complete('left', inlineValue('left', 'alpha'))
      harness.complete('right', inlineValue('right', 'beta'))
      harness.db.db
        .prepare('UPDATE tasks SET spec = ? WHERE id = ?')
        .run('something else', harness.taskId('merge'))

      const settlement = await harness.settle()

      expect(settlement.outcomes).toEqual([
        {
          taskId: harness.taskId('merge'),
          status: 'blocked',
          reason: 'workflow_native_fan_in_task_spec_mismatch'
        }
      ])
    } finally {
      harness.close()
    }
  })
})

function createHarness(input: { workflowRunId?: string } = {}) {
  const workflowRunId = input.workflowRunId ?? RUN_ID
  const db = new OrchestrationDb(':memory:')
  const repository = new CollaborationKernelRepository(':memory:')
  const dataPlane = new WorkflowDataPlane({
    repository,
    agents: { getManagedAgentInstances: () => [] },
    now: () => NOW
  })

  const published = definition(workflowRunId)
  const plan = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry()).compile(published)
  const adapted = adaptWorkflowV2ToV1(published, plan)
  const graph = planNativeWorkflowTaskGraph(adapted, plan)
  const run = db.createRun({
    objective: workflowRunId,
    coordinatorHandle: `studio-workflow:${workflowRunId}`,
    coordinatorPaneKey: `studio-workflow:${workflowRunId}`
  })
  const materialized = materializeNativeWorkflowTaskGraph(db, run.id, graph)
  new NativeWorkflowExecutionBindingRepository(db).insert({
    workflow_run_id: workflowRunId,
    correlation_id: `${workflowRunId}:correlation`,
    definition_version: published.version,
    execution_plan_hash: plan.planHash,
    definition_json: JSON.stringify(adapted),
    native_run_id: run.id,
    created_at: NOW,
    nodes: graph.nodes.map((node) => ({
      node_id: node.nodeId,
      ordinal: node.order,
      native_task_id: taskIdOf(node.nodeId),
      // Why: only a node that opened a provider session carries one. A fan-in node
      // never does, and the sweep must still find it.
      execution:
        node.kind === 'fan_in'
          ? null
          : {
              target_agent_id: AGENT,
              provider: 'grok',
              provider_session_id: `session-${node.nodeId}`
            }
    }))
  })

  function taskIdOf(nodeId: string): string {
    const id = materialized.taskIdByNodeId.get(nodeId)
    if (!id) {
      throw new Error(`unmapped node ${nodeId}`)
    }
    return id
  }

  function task(nodeId: string) {
    const task = db.getTask(taskIdOf(nodeId))
    if (!task) {
      throw new Error(`missing task ${nodeId}`)
    }
    return task
  }

  return {
    db,
    dataPlane,
    taskId: taskIdOf,
    task,
    complete(nodeId: string, value?: ValueRef, resultRef?: ResultRef) {
      db.updateTaskStatus(
        taskIdOf(nodeId),
        'completed',
        JSON.stringify({
          ...(value ? { valueRefs: [value] } : {}),
          ...(value || resultRef ? { resultRefs: [resultRef ?? providerResultRef(nodeId)] } : {})
        })
      )
    },
    result(nodeId: string): {
      resultRefs: unknown[]
      artifactRefs: unknown[]
      valueRefs: ValueRef[]
    } {
      return JSON.parse(task(nodeId).result!) as {
        resultRefs: unknown[]
        artifactRefs: unknown[]
        valueRefs: ValueRef[]
      }
    },
    settle: () =>
      settleReadyNativeWorkflowFanInTasks({ db, workflowDataPlane: dataPlane, workflowRunId }),
    projection: () => {
      const binding = new NativeWorkflowExecutionBindingRepository(db).get(workflowRunId)
      if (!binding) {
        throw new Error('binding missing')
      }
      return projectNativeWorkflowRun(db, binding)
    },
    /** The legacy dispatcher's own ready lookup: no run filter, every ready Task. */
    legacyReadyQuery: () => db.listTasks({ ready: true }).map((row) => row.id),
    dispatchCount: (nodeId: string) =>
      (
        db.db
          .prepare('SELECT COUNT(*) AS count FROM dispatch_contexts WHERE task_id = ?')
          .get(taskIdOf(nodeId)) as { count: number }
      ).count,
    workerDispatchCount: () =>
      (db.db.prepare('SELECT COUNT(*) AS count FROM worker_dispatches').get() as { count: number })
        .count,
    close: () => {
      repository.close()
      db.close()
    }
  }
}

function inlineValue(nodeId: string, text: string): ValueRef {
  return {
    schemaVersion: 1,
    refId: workflowOutputRefId(RUN_ID, nodeId, text, providerResultRef(nodeId).refId),
    kind: 'inline_json',
    scope: { kind: 'workflow', id: RUN_ID },
    schemaId: `workflow.output.${nodeId}`,
    value: text
  }
}

function providerResultRef(nodeId: string): ResultRef {
  return {
    schemaVersion: 1,
    refId: `result:${nodeId}`,
    kind: 'provider_message',
    scope: { kind: 'task', id: `${nodeId}-task:${nodeId}-run` },
    provider: 'grok',
    sessionId: `session-${nodeId}`,
    messageId: `message-${nodeId}`
  }
}

function definition(workflowId: string): WorkflowDefinitionV2 {
  return {
    schemaVersion: 2,
    workflowId,
    version: 1,
    lifecycle: 'published',
    title: 'Native fan-in workflow',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    nodes: [
      start(),
      agentTask('left'),
      agentTask('right'),
      {
        id: 'merge',
        type: 'fan_in',
        typeVersion: 1,
        title: 'merge',
        config: {
          inputs: {
            left: { kind: 'node_output', nodeId: 'left', port: 'result' },
            right: { kind: 'node_output', nodeId: 'right', port: 'result' }
          },
          mode: 'object',
          require: 'all'
        }
      },
      agentTask('after'),
      end()
    ],
    edges: [
      edge('start', 'output', 'left', 'input'),
      edge('start', 'output', 'right', 'input'),
      edge('left', 'result', 'merge', 'input'),
      edge('right', 'result', 'merge', 'input'),
      edge('merge', 'result', 'after', 'input'),
      edge('after', 'result', 'end', 'input')
    ],
    createdAt: NOW,
    updatedAt: NOW
  }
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
      bindings: {} as Record<string, JsonValue>,
      output: { mode: 'reply_ref' },
      retryPolicy: { maxAttempts: 1, backoff: 'none' },
      legacyWorkspaceId: WORKSPACE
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
