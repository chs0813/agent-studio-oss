/**
 * Explicit P3 multi-node native-authority canary: fan-in + human approval + a second task,
 * driven through `driveRun` against a real provider. Never run in the ordinary suite.
 *
 * Why `driveRun` and not `authority.run()`: admission still refuses a graph with more than one
 * task, a fan-in node or an approval node — that is exactly the gate X1 would open. This script
 * therefore materializes the graph and drives it directly, which is the only way a multi-node
 * native run can be proven today without opening admission.
 *
 * What it proves that the unit suite cannot: with a real provider, one drive opens both branch
 * turns, the fan-in aggregates two real results, the approval gate really parks and really
 * resumes, and — the S3 acceptance item — the legacy dispatcher is never invoked.
 */
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

import type { JsonValue } from '../../src/shared/agent-studio/collaboration-kernel-types'
import { CollaborationKernelRepository } from '../../src/main/collaboration-kernel/collaboration-kernel-repository'
import { GrokAcpSessionAdapter } from '../../src/main/native-session/grok-acp'
import { OrchestrationDb } from '../../src/main/runtime/orchestration/db'
import { WorkflowDataPlane } from '../../src/main/workflow/workflow-data-plane'
import { adaptWorkflowV2ToV1 } from '../../src/main/workflow-v2/workflow-v2-runtime-adapter'
import { createBuiltinWorkflowNodeRegistry } from '../../src/main/workflow-v2/workflow-node-registry'
import {
  materializeNativeWorkflowTaskGraph,
  planNativeWorkflowTaskGraph
} from '../../src/main/workflow-v2/native-workflow-task-graph'
import { NativeWorkflowExecutionAuthority } from '../../src/main/workflow-v2/native-workflow-execution-authority'
import { NativeWorkflowExecutionBindingRepository } from '../../src/main/workflow-v2/native-workflow-execution-binding-repository'
import { nativeWorkflowOutputPersistence } from '../../src/main/workflow/native-workflow-output-persistence'
import { WorkflowV2Compiler } from '../../src/main/workflow-v2/workflow-v2-compiler'
import { agentRegistry, workflowDefinition } from './native-workflow-multi-node-canary-graph'

const { values } = parseArgs({
  options: {
    execute: { type: 'boolean', default: false },
    directory: { type: 'string' },
    approver: { type: 'string', default: 'studio:canary-operator' }
  }
})
if (!values.execute || !values.directory) {
  throw new Error('Require --execute --directory <isolated-canary-directory>')
}

const directory = resolve(values.directory)
mkdirSync(directory, { recursive: true })
const adapter = new GrokAcpSessionAdapter({ requestTimeoutMs: 120_000 })
const db = new OrchestrationDb(join(directory, 'orchestration.sqlite'))
const kernel = new CollaborationKernelRepository(join(directory, 'kernel.sqlite'))
const runToken = `NATIVE_MULTI_${Date.now()}`
const agentId = `grok-native-${Date.now()}`
const model = 'agent-gateway-auto'
const workflowRunId = `workflow-run-${runToken}`
const approver = values.approver ?? 'studio:canary-operator'

try {
  const created = await adapter.createSession!({
    agent: 'grok',
    sessionId: '',
    managedAgentId: agentId,
    cwd: directory,
    model
  })
  const sessionId = created.providerSessionId ?? created.runtimeSessionId
  const agents = agentRegistry(agentId, sessionId, directory)
  const dataPlane = new WorkflowDataPlane({ repository: kernel, agents })
  const authority = new NativeWorkflowExecutionAuthority({
    orchestrationDb: db,
    agents,
    nativeSessionAdapters: new Map([['grok', adapter]]),
    // Why the data plane is named explicitly: `nativeWorkflowOutputPersistence` returns only the
    // two persist callbacks, so spreading it does *not* hand the authority its aggregation owner.
    // Without this dep every fan-in Task blocks with `workflow_native_fan_in_data_plane_unavailable`
    // — the exact failure the owner test pins.
    workflowDataPlane: dataPlane,
    ...nativeWorkflowOutputPersistence({ repository: kernel, dataPlane })
  })

  const definition = workflowDefinition(agentId, runToken)
  const plan = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry()).compile(definition)
  const adapted = adaptWorkflowV2ToV1(definition, plan)
  const graph = planNativeWorkflowTaskGraph(adapted, plan)
  const run = db.createRun({
    objective: `${definition.title} [${workflowRunId}]`,
    coordinatorHandle: `studio-workflow:${workflowRunId}`,
    coordinatorPaneKey: `studio-workflow:${workflowRunId}`
  })
  const materialized = materializeNativeWorkflowTaskGraph(db, run.id, graph)
  const taskIdOf = (nodeId: string): string => {
    const taskId = materialized.taskIdByNodeId.get(nodeId)
    if (!taskId) {
      throw new Error(`native_workflow_canary_unmapped_node:${nodeId}`)
    }
    return taskId
  }
  // Why every node starts unbound: this is the shape of a run nothing has dispatched yet, and
  // `bindNodeExecution` writes the provider facts when each turn opens. Pre-filling them would
  // skip exactly the write the run needs to make.
  new NativeWorkflowExecutionBindingRepository(db).insert({
    workflow_run_id: workflowRunId,
    correlation_id: `correlation-${runToken}`,
    definition_version: definition.version,
    execution_plan_hash: plan.planHash,
    definition_json: JSON.stringify(adapted),
    native_run_id: run.id,
    created_at: new Date().toISOString(),
    nodes: graph.nodes.map((node) => ({
      node_id: node.nodeId,
      ordinal: node.order,
      native_task_id: taskIdOf(node.nodeId),
      execution: null
    }))
  })

  // Pass 1..n: both branches run (they share one handle, so the second queues — the slice-10
  // contract, on a real provider), then the fan-in aggregates, then the gate parks.
  const firstDrive = await authority.driveRun(workflowRunId)
  const parked = authority.get(workflowRunId)
  const parkedStatus = parked?.status

  // Why the node detail is printed even on the happy path: a run can report `waiting_approval`
  // while a sibling is blocked, and `overallStatus` ranks `blocked` above it — so the gate
  // looking parked is not by itself evidence that nothing else failed.
  console.log(
    JSON.stringify(
      {
        stage: 'after-first-drive',
        runStatus: parkedStatus ?? null,
        nodes:
          parked?.nodes.map((node) => ({
            nodeId: node.nodeId,
            kind: node.kind,
            status: node.status,
            attempts: node.attempts,
            approvalId: node.approvalId ?? null,
            failureReason: node.failureReason ?? null
          })) ?? [],
        drive: {
          dispatched: firstDrive.dispatched,
          passes: firstDrive.passes,
          queued: firstDrive.queued
        },
        tasks: db.listTasks({ runId: run.id }).map((task) => ({
          id: task.id,
          status: task.status,
          result: (task.result ?? '').slice(0, 400)
        }))
      },
      null,
      2
    )
  )

  // Why the parked state is asserted before deciding: an approval node that never parked would
  // make the rest of the run indistinguishable from one where the decision was skipped.
  const gateParked =
    parkedStatus === 'waiting_approval' &&
    parked.nodes.some((node) => node.nodeId === 'gate' && node.status === 'waiting_approval')
  if (!gateParked) {
    throw new Error(`native_workflow_canary_gate_not_parked:${String(parkedStatus)}`)
  }

  const approved = await authority.resolveApproval({
    workflowRunId,
    nodeId: 'gate',
    actorId: approver,
    decision: 'approve'
  })
  const secondDrive = await authority.driveRun(workflowRunId)

  const finalRun = authority.get(workflowRunId)
  const mergeResult = parseJson(db.getTask(taskIdOf('merge'))?.result)
  const leftValue = nodeValueOf(mergeResult, 'left')
  const rightValue = nodeValueOf(mergeResult, 'right')
  // Why `after` is read directly rather than through `nodeValueOf`: it is a task node, so its
  // own result carries its value at the top level. Only a fan-in aggregate is keyed by port.
  const afterResult = parseJson(db.getTask(taskIdOf('after'))?.result)
  const afterValue = ownValue(afterResult)

  // Why these three tables: `worker_dispatches` is what a legacy sweep leaves behind, and
  // `dispatch_contexts` / `messages` are where it would have to record the work it stole.
  // A native run's Tasks each get a dispatch context from `createDispatchContext`; a stolen
  // Task would additionally appear in `worker_dispatches` and carry a worker handle.
  const legacyWorkerDispatches = countRows(db, 'worker_dispatches')
  const legacyMessages = countRows(db, 'messages')
  const nativeDispatchContexts = countRows(db, 'dispatch_contexts')
  const nativeTaskCount = db
    .listTasks({ runId: run.id })
    .filter((task) => task.run_id === run.id).length

  const ok =
    finalRun?.status === 'completed' &&
    approved.status !== 'failed' &&
    leftValue?.token === runToken &&
    rightValue?.token === runToken &&
    afterValue?.token === runToken &&
    legacyWorkerDispatches === 0 &&
    legacyMessages === 0 &&
    nativeDispatchContexts >= 3

  console.log(
    JSON.stringify(
      {
        ok,
        model,
        workflowRunId,
        nativeRunId: run.id,
        graph: { nodes: graph.nodes.length, tasks: nativeTaskCount },
        firstDrive: {
          dispatched: firstDrive.dispatched,
          passes: firstDrive.passes,
          queued: firstDrive.queued
        },
        secondDrive: { dispatched: secondDrive.dispatched, passes: secondDrive.passes },
        parkedStatus,
        gateParked,
        finalStatus: finalRun?.status ?? null,
        nodeStatuses:
          finalRun?.nodes.map((node) => ({ nodeId: node.nodeId, status: node.status })) ?? [],
        fanIn: { left: leftValue ?? null, right: rightValue ?? null },
        afterValue: afterValue ?? null,
        legacyDispatcher: {
          workerDispatches: legacyWorkerDispatches,
          messages: legacyMessages,
          nativeDispatchContexts
        },
        providerSessionId: sessionId
      },
      null,
      2
    )
  )
  if (!ok) {
    process.exitCode = 1
  }
} finally {
  await adapter.close()
  kernel.close()
  db.close()
}

function countRows(db: OrchestrationDb, table: string): number {
  const row = db.db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number }
  return row.count
}

function parseJson(raw: string | undefined): Record<string, JsonValue> | null {
  if (!raw) {
    return null
  }
  try {
    const parsed = JSON.parse(raw) as unknown
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, JsonValue>)
      : null
  } catch {
    return null
  }
}

/** Reads one node's value out of a fan-in aggregate, which is keyed by input port name. */
function nodeValueOf(
  aggregate: Record<string, JsonValue> | null,
  nodeId: string
): { node: string; token: string } | null {
  const raw = aggregate?.valueRefs?.[0]?.value
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return null
  }
  const branch = (raw as Record<string, JsonValue>)[nodeId]
  if (typeof branch !== 'object' || branch === null || Array.isArray(branch)) {
    return null
  }
  const candidate = branch as Record<string, JsonValue>
  if (typeof candidate.node === 'string' && typeof candidate.token === 'string') {
    return { node: candidate.node, token: candidate.token }
  }
  return null
}

/** Reads a task node's own structured value, which sits at the top level of its result. */
function ownValue(
  result: Record<string, JsonValue> | null
): { node: string; token: string } | null {
  const raw = result?.valueRefs?.[0]?.value
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return null
  }
  const candidate = raw as Record<string, JsonValue>
  if (typeof candidate.node === 'string' && typeof candidate.token === 'string') {
    return { node: candidate.node, token: candidate.token }
  }
  return null
}
