/** Real R5 chain canary. Default invocation remains a zero-provider static preflight. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'

import { CollaborationKernelRepository } from '../../src/main/collaboration-kernel/collaboration-kernel-repository'
import { CodexAppServerAdapter } from '../../src/main/native-session/codex-app-server'
import { OrchestrationDb } from '../../src/main/runtime/orchestration/db'
import { WorkflowDataPlane } from '../../src/main/workflow/workflow-data-plane'
import { NativeWorkflowExecutionAuthority } from '../../src/main/workflow-v2/native-workflow-execution-authority'
import { NativeWorkflowExecutionBindingRepository } from '../../src/main/workflow-v2/native-workflow-execution-binding-repository'
import { nativeWorkflowOutputPersistence } from '../../src/main/workflow/native-workflow-output-persistence'
import {
  materializeNativeWorkflowTaskGraph,
  planNativeWorkflowTaskGraph
} from '../../src/main/workflow-v2/native-workflow-task-graph'
import { adaptWorkflowV2ToV1 } from '../../src/main/workflow-v2/workflow-v2-runtime-adapter'
import { WorkflowV2Compiler } from '../../src/main/workflow-v2/workflow-v2-compiler'
import { createBuiltinWorkflowNodeRegistry } from '../../src/main/workflow-v2/workflow-node-registry'
import type { ManagedAgentInstance } from '../../src/shared/managed-agent-types'
import type { NativeSessionAdapter } from '../../src/shared/native-session-adapter-types'
import { withCanaryDeadline } from './native-artifact-canary-lifecycle'
import { scopedCanarySpawn } from './native-artifact-canary-process'
import {
  BUSINESS_ARTIFACT_FILE,
  BusinessArtifactReceiptSchema,
  businessArtifactCanaryReadiness,
  dynamicArtifactBusinessDefinition
} from './native-workflow-business-artifact-canary-support'

const TIMEOUT_MS = 240_000
const RECEIPT_FILE = 'native-workflow-business-artifact-receipt.json'
const StructuredValueSchema = z.object({ consumed: z.literal(true), token: z.string().min(1) })

const { values } = parseArgs({
  options: {
    execute: { type: 'boolean', default: false },
    directory: { type: 'string' },
    approver: { type: 'string', default: 'studio:canary-operator' }
  }
})

const readiness = businessArtifactCanaryReadiness()
if (!values.execute) {
  console.log(
    JSON.stringify({ status: readiness.ready ? 'ready' : 'blocked', ...readiness }, null, 2)
  )
} else if (!values.directory) {
  throw new Error('Require --execute --directory <isolated-canary-directory>')
} else if (!readiness.ready) {
  console.error(JSON.stringify({ status: 'blocked', ...readiness }, null, 2))
  process.exitCode = 1
} else {
  await run(values.directory, values.approver)
}

async function run(rawDirectory: string, approver: string): Promise<void> {
  const directory = resolve(rawDirectory)
  mkdirSync(directory, { recursive: true })
  const targetFile = join(directory, BUSINESS_ARTIFACT_FILE)
  const receiptFile = join(directory, RECEIPT_FILE)
  if (existsSync(receiptFile)) {
    throw new Error('business_artifact_receipt_already_exists')
  }

  const receipt = await withCanaryDeadline(TIMEOUT_MS, async (scope) => {
    const { setAppEnvironment } = await import('../../src/shared/app-environment')
    setAppEnvironment({
      getPath: () => directory,
      getAppPath: () => process.cwd(),
      getVersion: () => 'workflow-business-artifact-canary',
      isPackaged: () => false,
      onWillQuit: () => {},
      exit: (code) => {
        process.exitCode = code
      },
      getAppMetrics: () => []
    })
    const { initDataPath } = await import('../../src/main/persistence/loading-store/user-data-path')
    initDataPath()
    scope.checkpoint()
    const orchestrationPath = join(directory, 'orchestration.sqlite')
    const kernelPath = join(directory, 'kernel.sqlite')
    const db = new OrchestrationDb(orchestrationPath)
    const kernel = new CollaborationKernelRepository(kernelPath)
    scope.onCleanup(() => db.close())
    scope.onCleanup(() => kernel.close())
    const adapter: NativeSessionAdapter = new CodexAppServerAdapter({
      spawnProcess: scopedCanarySpawn(scope, directory, null)
    })
    scope.onCleanup(() => adapter.close())
    if (!adapter.sendWithReceipt) {
      throw new Error('business_artifact_codex_receipt_unavailable')
    }

    const token = `R5_BUSINESS_ARTIFACT_${Date.now()}`
    const workflowRunId = `workflow-run-${token}`
    const agentId = `codex-r5-${Date.now()}`
    const created = await adapter.createSession!({
      agent: 'codex',
      sessionId: '',
      managedAgentId: agentId,
      cwd: directory
    })
    scope.checkpoint()
    const sessionId = created.providerSessionId ?? created.runtimeSessionId
    const managedAgent: ManagedAgentInstance = {
      id: agentId,
      system: 'codex',
      displayName: 'Codex R5 business artifact canary',
      workspaceId: 'global-floating-terminal',
      workspacePath: directory,
      createdAt: new Date().toISOString(),
      lastOpenedAt: new Date().toISOString(),
      tabId: `r5-canary-tab-${Date.now()}`,
      providerSession: { key: 'session_id', id: sessionId }
    }
    const agents = { getManagedAgentInstances: () => [managedAgent] }
    const dataPlane = new WorkflowDataPlane({ repository: kernel, agents })
    const authority = new NativeWorkflowExecutionAuthority({
      orchestrationDb: db,
      agents,
      nativeSessionAdapters: new Map([['codex', adapter]]),
      workflowDataPlane: dataPlane,
      ...nativeWorkflowOutputPersistence({ repository: kernel, dataPlane })
    })

    const definition = dynamicArtifactBusinessDefinition({ agentId, token })
    const plan = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry()).compile(definition)
    const adapted = adaptWorkflowV2ToV1(definition, plan)
    const graph = planNativeWorkflowTaskGraph(adapted, plan)
    const nativeRun = db.createRun({
      objective: `${definition.title} [${workflowRunId}]`,
      coordinatorHandle: `studio-workflow:${workflowRunId}`,
      coordinatorPaneKey: `studio-workflow:${workflowRunId}`
    })
    const materialized = materializeNativeWorkflowTaskGraph(db, nativeRun.id, graph)
    const taskIdOf = (nodeId: string): string => {
      const taskId = materialized.taskIdByNodeId.get(nodeId)
      if (!taskId) {
        throw new Error(`business_artifact_unmapped_node:${nodeId}`)
      }
      return taskId
    }
    new NativeWorkflowExecutionBindingRepository(db).insert({
      workflow_run_id: workflowRunId,
      correlation_id: `correlation-${token}`,
      definition_version: definition.version,
      execution_plan_hash: plan.planHash,
      definition_json: JSON.stringify(adapted),
      native_run_id: nativeRun.id,
      created_at: new Date().toISOString(),
      nodes: graph.nodes.map((node) => ({
        node_id: node.nodeId,
        ordinal: node.order,
        native_task_id: taskIdOf(node.nodeId),
        execution: null
      }))
    })

    const firstDrive = await authority.driveRun(workflowRunId)
    scope.checkpoint()
    const parked = authority.get(workflowRunId)
    const source = parked?.nodes.find((node) => node.nodeId === 'produce')
    const gate = parked?.nodes.find((node) => node.nodeId === 'approve')
    const artifact = source?.artifactRefs?.find(
      (reference) =>
        reference.uri.startsWith('file:') && fileURLToPath(reference.uri) === targetFile
    )
    if (parked?.status !== 'waiting_approval' || gate?.status !== 'waiting_approval') {
      throw new Error('business_artifact_gate_not_parked')
    }
    if (!artifact?.sha256 || !existsSync(targetFile)) {
      throw new Error('business_artifact_source_not_materialized')
    }
    if (readFileSync(targetFile, 'utf8') !== `${token}\n`) {
      throw new Error('business_artifact_file_content_mismatch')
    }
    if (fileURLToPath(artifact.uri) !== targetFile) {
      throw new Error('business_artifact_uri_mismatch')
    }
    const metadata = kernel.getArtifactMetadata(artifact.refId)
    if (!metadata || metadata.sha256 !== artifact.sha256.slice('sha256:'.length)) {
      throw new Error('business_artifact_metadata_not_persisted')
    }

    await authority.resolveApproval({
      workflowRunId,
      nodeId: 'approve',
      actorId: approver,
      decision: 'approve'
    })
    const secondDrive = await authority.driveRun(workflowRunId)
    scope.checkpoint()
    const completed = authority.get(workflowRunId)
    const consumer = completed?.nodes.find((node) => node.nodeId === 'consume')
    const consumerValue = StructuredValueSchema.parse(consumer?.valueRefs?.[0]?.value)
    if (completed?.status !== 'completed' || consumerValue.token !== token) {
      throw new Error('business_artifact_consumer_not_completed')
    }

    const reopened = new CollaborationKernelRepository(kernelPath)
    const durableMetadata = reopened.getArtifactMetadata(artifact.refId)
    reopened.close()
    if (!durableMetadata || durableMetadata.uri !== artifact.uri) {
      throw new Error('business_artifact_reopen_not_persisted')
    }
    const legacyWorkerDispatches = countRows(db, 'worker_dispatches')
    const legacyMessages = countRows(db, 'messages')
    if (legacyWorkerDispatches !== 0 || legacyMessages !== 0) {
      throw new Error('business_artifact_legacy_dispatch_detected')
    }
    return {
      status: 'passed',
      token,
      workflowRunId,
      nativeRunId: nativeRun.id,
      providerSessionId: sessionId,
      firstDrive: { dispatched: firstDrive.dispatched, passes: firstDrive.passes },
      secondDrive: { dispatched: secondDrive.dispatched, passes: secondDrive.passes },
      approval: { nodeId: 'approve', actorId: approver },
      artifact,
      durableMetadata,
      consumerValue,
      legacyDispatcher: { workerDispatches: legacyWorkerDispatches, messages: legacyMessages },
      providerExitVerified: true,
      receiptFile
    }
  })

  const verifiedReceipt = BusinessArtifactReceiptSchema.parse(receipt)
  writeFileSync(receiptFile, `${JSON.stringify(verifiedReceipt, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
    flag: 'wx'
  })
  console.log(JSON.stringify(verifiedReceipt, null, 2))
}

function countRows(db: OrchestrationDb, table: 'worker_dispatches' | 'messages'): number {
  return z
    .object({ count: z.number().int().nonnegative() })
    .parse(db.db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get()).count
}
