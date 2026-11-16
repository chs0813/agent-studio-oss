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
import {
  driveNativeWorkflowRun,
  type NativeWorkflowNodeTurnTarget
} from './native-workflow-run-driver'

const NOW = '2026-09-19T12:00:00.000Z'
const WORKSPACE = 'global-floating-terminal'
const AGENT = 'agent-1'
/**
 * Why sibling nodes get a second agent: the driver opens at most one turn per provider
 * handle per pass, and a handle is `provider:<agent>`. Two siblings on one Managed Agent are
 * therefore sequenced across passes, which would move every pass count here by one and break
 * the "the second pass opens no turn at all" claim the chained fan-in case rests on.
 *
 * Distinct agents are what make the sibling shape a genuinely parallel one — and it is the
 * shape the production authority admits. The same-agent shape has its own case, with real
 * dispatch contexts, in `native-workflow-execution-authority-drive.test.ts`.
 */
const SECOND_AGENT = 'agent-2'
const RUN_ID = 'workflow-native-drive'

describe('driveNativeWorkflowRun', () => {
  it('advances a fan-in run node by node until every node is terminal', async () => {
    const harness = createHarness()

    try {
      // Why this is the positive control for the assertion at the end: the legacy
      // dispatcher's ready lookup has no run filter, so a `ready` Task *is* visible to
      // it. That the drive drains those Tasks is only meaningful if they were there.
      expect(harness.legacyReadyQuery()).toEqual(
        expect.arrayContaining([harness.taskId('left'), harness.taskId('right')])
      )

      const drive = await harness.drive()

      // `merge` is absent by construction: a fan-in node's work is aggregation, so
      // handing it to `startNodeTurn` would invent a provider session for it.
      expect(drive.dispatched).toEqual(['left', 'right', 'after'])
      expect(drive.passes).toBe(2)
      expect(harness.turns).toEqual(['left', 'right', 'after'])
      // The definition's own task spec is what reaches the turn, not a re-derived one.
      expect(harness.prompts).toEqual(['Run left', 'Run right', 'Run after'])

      expect(harness.task('left').status).toBe('completed')
      expect(harness.task('right').status).toBe('completed')
      expect(harness.task('after').status).toBe('completed')
      // The fan-in Task was completed by the aggregation executor, not by a dispatch.
      expect(harness.task('merge').status).toBe('completed')
      expect(harness.result('merge').valueRefs).toEqual([
        expect.objectContaining({ value: { left: 'left-value', right: 'right-value' } })
      ])

      // Every node terminal, so the run reports the multi-node completion signal.
      expect(harness.projection().status).toBe('completed')
      expect(harness.projection().nodes.map((node) => node.status)).toEqual([
        'completed',
        'completed',
        'completed',
        'completed'
      ])
    } finally {
      harness.close()
    }
  })

  it('never leaves a fan-in Task where the legacy dispatcher could pick it up', async () => {
    const harness = createHarness()

    try {
      await harness.drive()

      // Why all three: the ready query is the surface, and the two dispatch tables are
      // what a stolen Task would leave behind. A fan-in Task has no dispatch context of
      // its own, and this run must not create a worker dispatch anywhere.
      expect(harness.legacyReadyQuery()).not.toContain(harness.taskId('merge'))
      expect(harness.dispatchCount('merge')).toBe(0)
      expect(harness.workerDispatchCount()).toBe(0)
    } finally {
      harness.close()
    }
  })

  it('fails one node without stranding a sibling that can still make progress', async () => {
    const harness = createHarness({ failures: ['right'], definition: failureDefinition })

    try {
      const drive = await harness.drive()

      // `leftAfter` depends only on `left`, so it becomes ready in the pass after `left`
      // completed — i.e. after `right` had already failed. The drive must not stop at the
      // first failed node, or a run with independent branches would lose evidence it
      // could still have gathered.
      expect(drive.dispatched).toEqual(['left', 'right', 'leftAfter'])
      expect(drive.passes).toBe(2)

      expect(harness.task('left').status).toBe('completed')
      expect(harness.task('right').status).toBe('failed')
      expect(harness.task('leftAfter').status).toBe('completed')
      // `merge` waits on `right`, which can never complete: it stays exactly where
      // upstream left it rather than being promoted or failed by the drive.
      expect(harness.task('merge').status).toBe('pending')
      expect(harness.projection().nodes.find((node) => node.nodeId === 'right')).toMatchObject({
        status: 'failed',
        failureReason: 'provider_unavailable_right'
      })

      // A failed node is a run-level failure even though its sibling finished.
      expect(harness.projection().status).toBe('failed')
      expect(harness.dispatchCount('merge')).toBe(0)
      expect(harness.workerDispatchCount()).toBe(0)
    } finally {
      harness.close()
    }
  })

  it('keeps driving past a pass whose only work was settling a fan-in', async () => {
    const harness = createHarness({ definition: chainedFanInDefinition })

    try {
      const drive = await harness.drive()

      // The second pass opens no turn at all: the only node that could become ready was
      // another fan-in, which settles instead of dispatching. If a pass counted only the
      // turns it opened, the drive would stop there and leave `merge2` `ready` forever —
      // a Task nobody would ever settle.
      expect(drive.dispatched).toEqual(['left', 'right'])
      expect(drive.passes).toBe(2)
      expect(harness.task('merge').status).toBe('completed')
      expect(harness.task('merge2').status).toBe('completed')
      expect(harness.projection().status).toBe('completed')
    } finally {
      harness.close()
    }
  })

  it('refuses to drive a run whose persisted definition is not a definition', async () => {
    const harness = createHarness()

    try {
      // Valid JSON that is not a definition. Two readers parse this column — the driver
      // before it opens anything, and the projection behind the fan-in sweep
      // (`native-workflow-run-projection.ts`) — so this asserts the outcome, not which of
      // the two fired. Removing the driver's own check leaves this test green: the sweep
      // still throws one step later.
      harness.setDefinitionJson('{"nodes":[{"id":"left"}]}')

      await expect(harness.drive()).rejects.toThrow()
      expect(harness.turns).toEqual([])
    } finally {
      harness.close()
    }
  })

  it('rejects a run it has no binding for', async () => {
    const harness = createHarness()

    try {
      await expect(
        driveNativeWorkflowRun(
          {
            db: harness.db,
            bindings: new NativeWorkflowExecutionBindingRepository(harness.db),
            startNodeTurn: async () => {}
          },
          'workflow-absent'
        )
      ).rejects.toThrow('workflow_native_run_not_found')
    } finally {
      harness.close()
    }
  })

  it('reports no work when the run is already quiescent', async () => {
    const harness = createHarness()

    try {
      await harness.drive()
      const again = await harness.drive()

      // Every Task is terminal, so there is nothing left to open and nothing left to
      // aggregate — and no second provider turn may be spent on a finished run. The empty
      // `queued` is exhaustive rather than incidental: a finished run defers nothing, so a
      // node id appearing there would mean the driver still thought a handle was claimed.
      expect(again).toEqual({ dispatched: [], passes: 0, queued: [] })
      expect(harness.turns).toEqual(['left', 'right', 'after'])
    } finally {
      harness.close()
    }
  })

  it('stops instead of spinning when a node turn never settles its Task', async () => {
    // Why this matters: the node count is only a bound if a pass that finds work is
    // guaranteed to consume a node. A turn that resolves while leaving its Task `ready`
    // breaks that premise, and the drive must fail loudly rather than re-open the same
    // turn forever.
    const harness = createHarness({ completesTurns: false })

    try {
      await expect(harness.drive()).rejects.toThrow('workflow_native_advance_loop_guard')
      expect(harness.turns.every((nodeId) => nodeId !== 'merge')).toBe(true)
      expect(harness.turns.length).toBeGreaterThan(2)
    } finally {
      harness.close()
    }
  })
})

function createHarness(
  input: {
    workflowRunId?: string
    failures?: readonly string[]
    completesTurns?: boolean
    definition?: (workflowId: string) => WorkflowDefinitionV2
  } = {}
) {
  const workflowRunId = input.workflowRunId ?? RUN_ID
  const failures = new Set(input.failures ?? [])
  const completesTurns = input.completesTurns ?? true
  const db = new OrchestrationDb(':memory:')
  const repository = new CollaborationKernelRepository(':memory:')
  const dataPlane = new WorkflowDataPlane({
    repository,
    agents: { getManagedAgentInstances: () => [] },
    now: () => NOW
  })

  const published = (input.definition ?? fanInDefinition)(workflowRunId)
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
    // Why every node starts unbound: the drive is what discovers which node runs next,
    // so binding the sessions up front would hide exactly the ordering under test.
    nodes: graph.nodes.map((node) => ({
      node_id: node.nodeId,
      ordinal: node.order,
      native_task_id: taskIdOf(node.nodeId),
      execution: null
    }))
  })

  const turns: string[] = []
  const prompts: string[] = []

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
    turns,
    prompts,
    taskId: taskIdOf,
    task,
    drive: () =>
      driveNativeWorkflowRun(
        {
          db,
          bindings: new NativeWorkflowExecutionBindingRepository(db),
          workflowDataPlane: dataPlane,
          startNodeTurn: async (target: NativeWorkflowNodeTurnTarget) => {
            turns.push(target.node.node_id)
            prompts.push(target.task.prompt)
            if (failures.has(target.node.node_id)) {
              throw new Error(`provider_unavailable_${target.node.node_id}`)
            }
            if (!completesTurns) {
              return
            }
            db.updateTaskStatus(
              target.node.native_task_id,
              'completed',
              JSON.stringify({
                resultRefs: [providerResultRef(target.node.node_id)],
                valueRefs: [inlineValue(target.node.node_id)]
              })
            )
          }
        },
        workflowRunId
      ),
    result(nodeId: string): { valueRefs: ValueRef[] } {
      return JSON.parse(task(nodeId).result!) as { valueRefs: ValueRef[] }
    },
    projection: () => {
      const binding = new NativeWorkflowExecutionBindingRepository(db).get(workflowRunId)
      if (!binding) {
        throw new Error('binding missing')
      }
      return projectNativeWorkflowRun(db, binding)
    },
    /** The legacy dispatcher's own ready lookup: no run filter, every ready Task. */
    legacyReadyQuery: () => db.listTasks({ ready: true }).map((row) => row.id),
    setDefinitionJson: (value: string) => {
      db.db
        .prepare(
          'UPDATE studio_workflow_execution_bindings SET definition_json = ? WHERE workflow_run_id = ?'
        )
        .run(value, workflowRunId)
    },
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

function inlineValue(nodeId: string): ValueRef {
  return {
    schemaVersion: 1,
    refId: workflowOutputRefId(RUN_ID, nodeId, `${nodeId}-value`, providerResultRef(nodeId).refId),
    kind: 'inline_json',
    scope: { kind: 'workflow', id: RUN_ID },
    schemaId: `workflow.output.${nodeId}`,
    value: `${nodeId}-value`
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

/** `start → {left, right} → merge → after`, plus `start → right`: the fan-in shape. */
function fanInDefinition(workflowId: string): WorkflowDefinitionV2 {
  return {
    schemaVersion: 2,
    workflowId,
    version: 1,
    lifecycle: 'published',
    title: 'Native drive workflow',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    nodes: [
      start(),
      agentTask('left'),
      agentTask('right', SECOND_AGENT),
      merge(),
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

/**
 * The same fan-in shape with one independent consumer of `left`, so a node that fails in
 * the first pass still has a sibling that becomes ready in a later pass. `leftAfter` is a
 * dead end: a second edge into `end` is a compile error, not a richer graph.
 */
function failureDefinition(workflowId: string): WorkflowDefinitionV2 {
  return {
    schemaVersion: 2,
    workflowId,
    version: 1,
    lifecycle: 'published',
    title: 'Native drive failure workflow',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    nodes: [
      start(),
      agentTask('left'),
      agentTask('right', SECOND_AGENT),
      agentTask('leftAfter'),
      merge(),
      end()
    ],
    edges: [
      edge('start', 'output', 'left', 'input'),
      edge('start', 'output', 'right', 'input'),
      edge('left', 'result', 'leftAfter', 'input'),
      edge('left', 'result', 'merge', 'input'),
      edge('right', 'result', 'merge', 'input'),
      edge('merge', 'result', 'end', 'input')
    ],
    createdAt: NOW,
    updatedAt: NOW
  }
}

/**
 * Two fan-ins in series, so the pass that settles the first one opens no provider turn.
 * That is the only shape in which "a pass did work" and "a pass opened a turn" differ.
 */
function chainedFanInDefinition(workflowId: string): WorkflowDefinitionV2 {
  return {
    schemaVersion: 2,
    workflowId,
    version: 1,
    lifecycle: 'published',
    title: 'Native drive chained fan-in workflow',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    nodes: [
      start(),
      agentTask('left'),
      agentTask('right', SECOND_AGENT),
      merge(),
      mergeAgain(),
      end()
    ],
    edges: [
      edge('start', 'output', 'left', 'input'),
      edge('start', 'output', 'right', 'input'),
      edge('left', 'result', 'merge', 'input'),
      edge('right', 'result', 'merge', 'input'),
      edge('merge', 'result', 'merge2', 'input'),
      edge('merge2', 'result', 'end', 'input')
    ],
    createdAt: NOW,
    updatedAt: NOW
  }
}

function merge(): WorkflowNodeDefinitionV2 {
  return {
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
  }
}

function mergeAgain(): WorkflowNodeDefinitionV2 {
  return {
    id: 'merge2',
    type: 'fan_in',
    typeVersion: 1,
    title: 'merge2',
    config: {
      inputs: { merge: { kind: 'node_output', nodeId: 'merge', port: 'result' } },
      mode: 'object',
      require: 'all'
    }
  }
}

function start(): WorkflowNodeDefinitionV2 {
  return { id: 'start', type: 'start', typeVersion: 1, title: 'start', config: {} }
}

function end(): WorkflowNodeDefinitionV2 {
  return { id: 'end', type: 'end', typeVersion: 1, title: 'end', config: {} }
}

function agentTask(id: string, agentId: string = AGENT): WorkflowNodeDefinitionV2 {
  return {
    id,
    type: 'agent_task',
    typeVersion: 1,
    title: id,
    config: {
      target: { mode: 'fixed_agent', agentId },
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
