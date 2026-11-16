/**
 * Explicit P3 failure-path canary: one branch of a real multi-node graph is pointed at an agent
 * the registry does not know, so it fails on the dispatch path a real run takes. Never run in the
 * ordinary suite.
 *
 * Why this exists beside the happy-path canary: admission is the gate in front of multi-node,
 * fan-in and approval, and proving those three on the path where everything succeeds proves only
 * that the success case works. A failure path that is merely unit-tested has never been seen to
 * produce its failure code on a real run — and a wrong failure code, or a sibling run stranding
 * because one branch died, is exactly the kind of defect that opening admission would ship.
 *
 * What it asserts with a real provider: the failed node reports a named failure code, the sibling
 * that could still finish did finish (evidence is not lost), the fan-in is neither promoted nor
 * failed by the drive, the run fails as a run, and the legacy dispatcher left no trace.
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
    failingNode: { type: 'string', default: 'right' }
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
const runToken = `NATIVE_FAIL_${Date.now()}`
const agentId = `grok-native-${Date.now()}`
const model = 'agent-gateway-auto'
const workflowRunId = `workflow-run-${runToken}`
const failingNode = values.failingNode ?? 'right'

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
    // Same seam as the happy-path canary: spreading the output persistence does not hand the
    // authority its data plane, and omitting it blocks every fan-in Task.
    workflowDataPlane: dataPlane,
    ...nativeWorkflowOutputPersistence({ repository: kernel, dataPlane })
  })

  const definition = workflowDefinition(agentId, runToken, failingNode)
  const plan = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry()).compile(definition)
  const adapted = adaptWorkflowV2ToV1(definition, plan)
  const graph = planNativeWorkflowTaskGraph(adapted, plan)
  const run = db.createRun({
    objective: `${definition.title} [failure] [${workflowRunId}]`,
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

  // One drive is enough: the failing branch has no turn to open and no retry budget left, so the
  // drive settles and stops. The gate never parks, which is itself part of what is being proved.
  const drive = await authority.driveRun(workflowRunId)
  const finalRun = authority.get(workflowRunId)
  const nodeOf = (nodeId: string) => finalRun?.nodes.find((node) => node.nodeId === nodeId)
  const mergeResult = parseJson(db.getTask(taskIdOf('merge'))?.result)
  const leftValue = ownValue(parseJson(db.getTask(taskIdOf('left'))?.result))

  const legacyWorkerDispatches = countRows(db, 'worker_dispatches')
  const legacyMessages = countRows(db, 'messages')

  // Why each clause is here rather than a single "it failed" check: a wrong failure code, a lost
  // sibling result, or a promoted fan-in would each leave the run looking failed for the wrong
  // reason, and only the split can tell them apart.
  const ok =
    finalRun?.status === 'failed' &&
    nodeOf(failingNode)?.status === 'failed' &&
    typeof nodeOf(failingNode)?.failureReason === 'string' &&
    nodeOf(failingNode)!.failureReason!.length > 0 &&
    nodeOf('left')?.status === 'completed' &&
    leftValue?.token === runToken &&
    Boolean(mergeResult) === false &&
    db.getTask(taskIdOf('merge'))?.status === 'pending' &&
    legacyWorkerDispatches === 0 &&
    legacyMessages === 0

  console.log(
    JSON.stringify(
      {
        ok,
        model,
        workflowRunId,
        nativeRunId: run.id,
        failingNode,
        drive: { dispatched: drive.dispatched, passes: drive.passes, queued: drive.queued },
        finalStatus: finalRun?.status ?? null,
        nodeStatuses:
          finalRun?.nodes.map((node) => ({
            nodeId: node.nodeId,
            kind: node.kind,
            status: node.status,
            failureReason: node.failureReason ?? null
          })) ?? [],
        siblingEvidence: { left: leftValue ?? null },
        fanInTaskStatus: db.getTask(taskIdOf('merge'))?.status ?? null,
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
