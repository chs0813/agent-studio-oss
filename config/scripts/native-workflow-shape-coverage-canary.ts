/**
 * Explicit P3 shape-coverage canary: three inputs into one fan-in, two approval gates in sequence
 * with a task between them, and a task after the second gate. Never run in the ordinary suite.
 *
 * Why this exists beside the two-branch canary: when native admission opened, the evidence for the
 * shapes it now accepts was one graph — two branches, one fan-in, one gate. That is evidence about
 * that graph. This run carries the three shapes named as unverified (a three-input fan-in, chained
 * approval gates, and work on both sides of the second gate), so the case for routing a multi-node
 * graph without asking rests on more than a single arrangement.
 *
 * It drives through `driveRun` for the same reason the others do: it proves the shapes on the path
 * that carries them, whichever entry point a real run happens to take.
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
import {
  agentRegistry,
  threeInputFanInTwoGatesDefinition
} from './native-workflow-multi-node-canary-graph'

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
const runToken = `NATIVE_SHAPES_${Date.now()}`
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
    // Same seam as the other canaries: spreading the output persistence does not hand the authority
    // its data plane, and a fan-in Task blocks without one.
    workflowDataPlane: dataPlane,
    ...nativeWorkflowOutputPersistence({ repository: kernel, dataPlane })
  })

  const definition = threeInputFanInTwoGatesDefinition(agentId, runToken)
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

  // Pass 1..n: three branches on one handle (two queue), the fan-in aggregates all three, then the
  // first gate parks. The second gate only becomes reachable after the first is decided.
  const firstDrive = await authority.driveRun(workflowRunId)
  const parkedAtFirstGate = authority.get(workflowRunId)
  const firstGateParked = parkedAtFirstGate?.status === 'waiting_approval'

  // Why the parked state is asserted before deciding: a gate that never parked would make the rest
  // of the run indistinguishable from one where the decision was skipped.
  if (!firstGateParked) {
    throw new Error(
      `native_workflow_canary_first_gate_not_parked:${String(parkedAtFirstGate?.status)}`
    )
  }
  await authority.resolveApproval({
    workflowRunId,
    nodeId: 'gate1',
    actorId: approver,
    decision: 'approve'
  })
  const secondDrive = await authority.driveRun(workflowRunId)
  const parkedAtSecondGate = authority.get(workflowRunId)
  const secondGateParked = parkedAtSecondGate?.status === 'waiting_approval'
  if (!secondGateParked) {
    throw new Error(
      `native_workflow_canary_second_gate_not_parked:${String(parkedAtSecondGate?.status)}`
    )
  }
  await authority.resolveApproval({
    workflowRunId,
    nodeId: 'gate2',
    actorId: approver,
    decision: 'approve'
  })
  const finalDrive = await authority.driveRun(workflowRunId)

  const finalRun = authority.get(workflowRunId)
  const mergeResult = parseJson(db.getTask(taskIdOf('merge'))?.result)
  // Why two readers: a task node's value is flat (`{node, token}`), while a fan-in aggregate is
  // keyed by input port (`{a: {node, token}, ...}`). Reading one with the other's shape returns
  // null, which is how the first version of this script reported `midValue: null` for a node that
  // had in fact completed with the right value.
  const aggregate = aggregateValue(mergeResult)
  const midValue = ownValue(parseJson(db.getTask(taskIdOf('mid'))?.result))
  const tailValue = ownValue(parseJson(db.getTask(taskIdOf('tail'))?.result))
  const legacyWorkerDispatches = countRows(db, 'worker_dispatches')
  const legacyMessages = countRows(db, 'messages')

  const ok =
    finalRun?.status === 'completed' &&
    aggregate !== null &&
    ['a', 'b', 'c'].every((id) => aggregate?.[id]?.token === runToken) &&
    midValue?.token === runToken &&
    tailValue?.token === runToken &&
    legacyWorkerDispatches === 0 &&
    legacyMessages === 0

  console.log(
    JSON.stringify(
      {
        ok,
        model,
        workflowRunId,
        nativeRunId: run.id,
        graph: { nodes: graph.nodes.length, tasks: materialized.taskIdByNodeId.size },
        firstDrive: {
          dispatched: firstDrive.dispatched,
          passes: firstDrive.passes,
          queued: firstDrive.queued
        },
        secondDrive: { dispatched: secondDrive.dispatched, passes: secondDrive.passes },
        finalDrive: { dispatched: finalDrive.dispatched, passes: finalDrive.passes },
        firstGateParked,
        secondGateParked,
        finalStatus: finalRun?.status ?? null,
        nodeStatuses:
          finalRun?.nodes.map((node) => ({
            nodeId: node.nodeId,
            kind: node.kind,
            status: node.status
          })) ?? [],
        threeInputFanIn: aggregate ?? null,
        midValue: midValue ?? null,
        tailValue: tailValue ?? null,
        legacyDispatcher: { workerDispatches: legacyWorkerDispatches, messages: legacyMessages },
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

/** Reads a task node's own structured value, which sits flat at the top level of its result. */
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

/**
 * Reads a fan-in aggregate, which is keyed by the input port each branch fed.
 *
 * Why this is a separate reader from `ownValue`: a task node's value is flat, an aggregate is
 * nested. Reading one with the other's shape returns null — which is how the first version of this
 * script reported `midValue: null` for a node that had completed with exactly the right value.
 */
function aggregateValue(
  result: Record<string, JsonValue> | null
): Record<string, { node: string; token: string }> | null {
  const raw = result?.valueRefs?.[0]?.value
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return null
  }
  const candidate = raw as Record<string, JsonValue>
  const out: Record<string, { node: string; token: string }> = {}
  for (const [key, value] of Object.entries(candidate)) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return null
    }
    const branch = value as Record<string, JsonValue>
    if (typeof branch.node === 'string' && typeof branch.token === 'string') {
      out[key] = { node: branch.node, token: branch.token }
    } else {
      return null
    }
  }
  return out
}
