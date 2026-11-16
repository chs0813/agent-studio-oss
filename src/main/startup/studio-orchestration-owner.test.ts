import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import type { ResultRef, ValueRef } from '../../shared/agent-studio/collaboration-kernel-types'
import { taskBusScopeId } from '../../shared/agent-studio/task-bus-types'
import { workflowOutputRefId } from '../workflow/workflow-data-plane-utils'
import type {
  JsonValue,
  WorkflowDefinitionV2,
  WorkflowEdgeDefinitionV2,
  WorkflowNodeDefinitionV2
} from '../../shared/agent-studio/workflow-v2-types'
import { OrchestrationDb } from '../runtime/orchestration/db'
import { NativeWorkflowExecutionBindingRepository } from '../workflow-v2/native-workflow-execution-binding-repository'
import { adaptWorkflowV2ToV1 } from '../workflow-v2/workflow-v2-runtime-adapter'
import { createBuiltinWorkflowNodeRegistry } from '../workflow-v2/workflow-node-registry'
import { WorkflowV2Compiler } from '../workflow-v2/workflow-v2-compiler'
import {
  materializeNativeWorkflowTaskGraph,
  planNativeWorkflowTaskGraph
} from '../workflow-v2/native-workflow-task-graph'
import {
  createStudioOrchestrationOwnerSlot,
  type StudioOrchestrationOwner
} from './studio-orchestration-owner'

const store = { getManagedAgentInstances: () => [] }

function createHarness() {
  const directory = mkdtempSync(join(tmpdir(), 'agent-studio-orchestration-owner-'))
  const orchestrationDb = new OrchestrationDb(join(directory, 'orchestration.sqlite'))
  const slot = createStudioOrchestrationOwnerSlot()
  let acquired: StudioOrchestrationOwner | null = null
  return {
    directory,
    orchestrationDb,
    current: () => slot.current(),
    release: () => slot.release(),
    acquire: () => {
      acquired ??= slot.acquire({
        userDataPath: directory,
        store,
        runtime: { getOrchestrationDb: () => orchestrationDb }
      })
      return acquired
    },
    dispose: async () => {
      await acquired?.ensureRoomV2()?.close()
      acquired?.collaborationKernel.close()
      orchestrationDb.close()
      rmSync(directory, { recursive: true, force: true })
    }
  }
}

/** Seed one native Workflow run whose provider turn is not terminal yet. */
function seedInFlightRun(db: OrchestrationDb, workflowRunId: string) {
  const run = db.createRun({
    objective: workflowRunId,
    coordinatorHandle: `studio-workflow:${workflowRunId}`,
    coordinatorPaneKey: `studio-workflow:${workflowRunId}`
  })
  const task = db.createTask({
    runId: run.id,
    taskTitle: workflowRunId,
    displayName: workflowRunId,
    spec: 'work'
  })
  new NativeWorkflowExecutionBindingRepository(db).insert({
    workflow_run_id: workflowRunId,
    correlation_id: `${workflowRunId}:correlation`,
    definition_version: 1,
    execution_plan_hash: `${workflowRunId}:plan`,
    definition_json: '{}',
    native_run_id: run.id,
    created_at: new Date().toISOString(),
    nodes: [
      {
        node_id: 'node-1',
        ordinal: 0,
        native_task_id: task.id,
        execution: {
          target_agent_id: 'agent-1',
          provider: 'claude',
          provider_session_id: 'session-1'
        }
      }
    ]
  })
  // A dispatch receipt is what makes the turn possibly started (M4 restart rule).
  db.createDispatchContext({
    taskId: task.id,
    assigneeHandle: `provider:claude:${workflowRunId}`,
    creator: { kind: 'system' },
    maxDepth: 4
  })
  return task.id
}

describe('Studio orchestration process owner', () => {
  it('initializes the existing Room recovery owner without requiring a desktop or Room page', async () => {
    const harness = createHarness()
    try {
      expect(harness.acquire()).not.toBeNull()
      expect(existsSync(join(harness.directory, 'room-v2.sqlite'))).toBe(true)
      expect(harness.current()?.ensureRoomV2()).toBe(harness.current()?.ensureRoomV2())
    } finally {
      await harness.dispose()
    }
  })
  it('hands the window the same kernel, data plane and authority headless serve composed', async () => {
    const harness = createHarness()
    try {
      const serve = harness.acquire()
      const desktop = harness.acquire()

      expect(serve).not.toBeNull()
      expect(harness.current()).toBe(serve)
      expect(desktop).toBe(serve)
      expect(desktop?.collaborationKernel).toBe(serve?.collaborationKernel)
      expect(desktop?.workflowDataPlane).toBe(serve?.workflowDataPlane)
      expect(desktop?.nativeWorkflowAuthority).toBe(serve?.nativeWorkflowAuthority)
      harness.release()
      expect(harness.current()).toBeNull()
    } finally {
      await harness.dispose()
    }
  })

  it('attaches Room v2 to the owned kernel instead of replacing it', async () => {
    const harness = createHarness()
    try {
      const owner = harness.acquire()
      const first = owner?.ensureRoomV2()
      const second = owner?.ensureRoomV2()

      expect(first).not.toBeNull()
      expect(second).toBe(first)
      expect(owner?.collaborationKernel.repository).toBeDefined()
    } finally {
      await harness.dispose()
    }
  })

  it('reconciles interrupted runs once, so a later acquire cannot fail live runs', async () => {
    const harness = createHarness()
    try {
      // A provider turn left non-terminal by the previous process must fail closed.
      const interruptedTaskId = seedInFlightRun(harness.orchestrationDb, 'workflow-interrupted')
      const owner = harness.acquire()

      expect(owner?.restartReconciliation.failedWorkflowRunIds).toEqual(['workflow-interrupted'])
      expect(harness.orchestrationDb.getTask(interruptedTaskId)?.status).toBe('failed')

      // A run this process is executing must survive every later boundary.
      const liveTaskId = seedInFlightRun(harness.orchestrationDb, 'workflow-live')
      expect(harness.acquire()).toBe(owner)
      expect(harness.orchestrationDb.getTask(liveTaskId)?.status).not.toBe('failed')
    } finally {
      await harness.dispose()
    }
  })

  it('hands the authority the aggregation owner, so a ready fan-in Task settles', async () => {
    const harness = createHarness()
    try {
      const owner = harness.acquire()
      const seeded = seedReadyFanInRun(harness.orchestrationDb, 'workflow-owner-fan-in')

      // Why the drive and not a direct sweep: settling a fan-in Task is the driver's step — it
      // runs on every pass, scoped to one run — and this used to reach it through a public
      // wrapper on the authority whose only caller was this test. Driving the run instead keeps
      // the proof on the path production actually takes.
      await owner!.nativeWorkflowAuthority.driveRun('workflow-owner-fan-in')

      // Why this drives the factory: an owner that composed the authority without its
      // data plane would block the Task with `workflow_native_fan_in_data_plane_unavailable`.
      const mergeTask = harness.orchestrationDb.getTask(seeded.taskIdOf('merge'))!
      expect(mergeTask.status).toBe('completed')
      const stored = JSON.parse(mergeTask.result!) as {
        valueRefs: { value: JsonValue }[]
      }
      expect(stored.valueRefs[0]?.value).toEqual({ left: 'left-value', right: 'right-value' })
    } finally {
      await harness.dispose()
    }
  })
})

/**
 * Seeds a real fan-in graph through the production mapper, then completes both inputs
 * so the fan-in Task is `ready`. Nothing here is a stand-in for the production path:
 * the point is that the owner's own authority settles it.
 */
function seedReadyFanInRun(db: OrchestrationDb, workflowRunId: string) {
  const published = fanInDefinition(workflowRunId)
  const plan = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry()).compile(published)
  const adapted = adaptWorkflowV2ToV1(published, plan)
  const graph = planNativeWorkflowTaskGraph(adapted, plan)
  const run = db.createRun({
    objective: workflowRunId,
    coordinatorHandle: `studio-workflow:${workflowRunId}`,
    coordinatorPaneKey: `studio-workflow:${workflowRunId}`
  })
  const materialized = materializeNativeWorkflowTaskGraph(db, run.id, graph)
  const taskIdOf = (nodeId: string): string => {
    const taskId = materialized.taskIdByNodeId.get(nodeId)
    if (!taskId) {
      throw new Error(`unmapped node ${nodeId}`)
    }
    return taskId
  }
  new NativeWorkflowExecutionBindingRepository(db).insert({
    workflow_run_id: workflowRunId,
    correlation_id: `${workflowRunId}:correlation`,
    definition_version: published.version,
    execution_plan_hash: plan.planHash,
    definition_json: JSON.stringify(adapted),
    native_run_id: run.id,
    created_at: '2026-09-19T12:00:00.000Z',
    nodes: graph.nodes.map((node) => ({
      node_id: node.nodeId,
      ordinal: node.order,
      native_task_id: taskIdOf(node.nodeId),
      execution:
        node.kind === 'fan_in'
          ? null
          : {
              target_agent_id: 'agent-1',
              provider: 'grok',
              provider_session_id: `session-${node.nodeId}`
            }
    }))
  })
  for (const nodeId of ['left', 'right']) {
    db.updateTaskStatus(
      taskIdOf(nodeId),
      'completed',
      JSON.stringify({
        resultRefs: [providerResultRef(workflowRunId, nodeId, taskIdOf(nodeId))],
        valueRefs: [inlineValue(workflowRunId, nodeId, taskIdOf(nodeId))]
      })
    )
  }
  return { taskIdOf }
}

function inlineValue(workflowRunId: string, nodeId: string, taskId: string): ValueRef {
  const value = `${nodeId}-value`
  const result = providerResultRef(workflowRunId, nodeId, taskId)
  return {
    schemaVersion: 1,
    refId: workflowOutputRefId(workflowRunId, nodeId, value, result.refId),
    kind: 'inline_json',
    scope: { kind: 'workflow', id: workflowRunId },
    schemaId: `workflow.output.${nodeId}`,
    value
  }
}

function providerResultRef(workflowRunId: string, nodeId: string, taskId: string): ResultRef {
  return {
    schemaVersion: 1,
    refId: `result:${nodeId}`,
    kind: 'provider_message',
    scope: { kind: 'task', id: taskBusScopeId(taskId, workflowRunId) },
    provider: 'grok',
    sessionId: `session-${nodeId}`,
    messageId: `message-${nodeId}`
  }
}

function fanInDefinition(workflowId: string): WorkflowDefinitionV2 {
  return {
    schemaVersion: 2,
    workflowId,
    version: 1,
    lifecycle: 'published',
    title: 'Owner fan-in workflow',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'start', config: {} },
      agentTaskNode('left'),
      agentTaskNode('right'),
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
      { id: 'end', type: 'end', typeVersion: 1, title: 'end', config: {} }
    ],
    edges: [
      fanInEdge('start', 'output', 'left', 'input'),
      fanInEdge('start', 'output', 'right', 'input'),
      fanInEdge('left', 'result', 'merge', 'input'),
      fanInEdge('right', 'result', 'merge', 'input'),
      fanInEdge('merge', 'result', 'end', 'input')
    ],
    createdAt: '2026-09-19T12:00:00.000Z',
    updatedAt: '2026-09-19T12:00:00.000Z'
  }
}

function agentTaskNode(id: string): WorkflowNodeDefinitionV2 {
  return {
    id,
    type: 'agent_task',
    typeVersion: 1,
    title: id,
    config: {
      target: { mode: 'fixed_agent', agentId: 'agent-1' },
      promptTemplate: `Run ${id}`,
      bindings: {} as Record<string, JsonValue>,
      output: { mode: 'reply_ref' },
      retryPolicy: { maxAttempts: 1, backoff: 'none' },
      legacyWorkspaceId: 'global-floating-terminal'
    }
  }
}

function fanInEdge(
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
