import type { LegacyNativeWorkflowFixture } from '../workflow-v2/legacy-native-workflow.fixture'
import { afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { WorkflowDefinitionV2 } from '../../shared/agent-studio/workflow-v2-types'
import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import type { NativeWorkflowExecutionAuthority } from '../workflow-v2/native-workflow-execution-authority'
import type { RoomWorkflowReviewRoundHandler } from '../room-v2/room-v2-workflow-review-tool'
import { WorkflowV2Compiler } from '../workflow-v2/workflow-v2-compiler'
import { createBuiltinWorkflowNodeRegistry } from '../workflow-v2/workflow-node-registry'
import {
  HistoricalWorkflowRepository,
  seedHistoricalWorkflowVersion
} from '../workflow-v2/historical-workflow-version.fixture'
import { adaptWorkflowV2ToV1 } from '../workflow-v2/workflow-v2-runtime-adapter'
import { WorkflowReviewIntentDispatcher } from './workflow-review-intent-dispatcher'

const NOW = '2026-09-27T12:00:00.000Z'
const repositories: { close(): void; path: string }[] = []
const workspaceDirs: string[] = []
afterEach(() => {
  for (const dir of workspaceDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
  for (const repository of repositories.splice(0)) {
    repository.close()
    if (repository.path !== ':memory:') {
      rmSync(repository.path, { force: true })
      rmSync(`${repository.path}-wal`, { force: true })
      rmSync(`${repository.path}-shm`, { force: true })
    }
  }
})
export function dispatcherFixture(
  changeGraph?: (graph: WorkflowDefinitionV2) => void,
  kernelPath = ':memory:'
) {
  const kernel = new HistoricalWorkflowRepository(kernelPath)
  let closed = false
  // Teardown goes through this so a test that simulates process death cannot double close.
  const closeKernel = () => {
    if (closed) {
      return
    }
    closed = true
    kernel.close()
  }
  repositories.push({ path: kernelPath, close: closeKernel })
  const task = (id: string): WorkflowDefinitionV2['nodes'][number] => ({
    id,
    type: 'agent_task',
    typeVersion: 1,
    title: id,
    config: {
      target: { mode: 'fixed_agent', agentId: id },
      promptTemplate: id === 'reviewer' ? 'Review {{draft}}' : 'Produce draft {{roundInput}}',
      bindings:
        id === 'reviewer'
          ? { draft: { kind: 'node_output', nodeId: 'executor', port: 'result' } }
          : { roundInput: { kind: 'review_round_input' } },
      output: {
        mode: 'structured',
        schema:
          id === 'reviewer'
            ? { type: 'object', required: ['decision', 'receivedDraft'] }
            : { type: 'object' }
      },
      retryPolicy: { maxAttempts: 1, backoff: 'none' },
      legacyWorkspaceId: 'global-floating-terminal'
    }
  })
  const graph: WorkflowDefinitionV2 = {
    schemaVersion: 2,
    workflowId: 'review-plan',
    version: 1,
    lifecycle: 'draft',
    title: 'Review',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    createdAt: NOW,
    updatedAt: NOW,
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      task('executor'),
      task('reviewer'),
      { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
    ],
    edges: [
      ['start', 'executor'],
      ['executor', 'reviewer'],
      ['reviewer', 'end']
    ].map(([from, to]) => ({
      id: `${from}-${to}`,
      source: { nodeId: from!, port: from === 'start' ? 'output' : 'result' },
      target: { nodeId: to!, port: 'input' }
    }))
  }
  changeGraph?.(graph)
  const compiler = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry())
  const published = seedHistoricalWorkflowVersion({
    repository: kernel,
    compiler,
    definition: graph
  })
  // Why a real directory: acceptance pins the approved root as the canonical workspace path, so the
  // fixture must point at a directory that actually exists for a promotion to record an authority.
  const workspacePath = mkdtempSync(join(tmpdir(), 'a04-review-ws-'))
  workspaceDirs.push(workspacePath)
  const agents: ManagedAgentInstance[] = ['coordinator', 'executor', 'reviewer'].map((id) => ({
    id,
    system: id === 'reviewer' ? 'grok' : 'codex',
    displayName: id,
    workspaceId: 'global-floating-terminal',
    workspacePath,
    tabId: id,
    createdAt: NOW,
    lastOpenedAt: NOW,
    providerSession: {
      key: id === 'reviewer' ? 'conversation_id' : 'session_id',
      id: `${id}-session`
    },
    providerSessionLifecycle: 'durable'
  }))
  const authorization = {
    roomId: 'room',
    agentId: 'coordinator',
    provider: 'codex',
    sessionId: 'coordinator-room',
    turnId: 'turn',
    callId: 'call',
    wakeId: 'wake',
    eventId: 'event',
    membershipEpoch: 1,
    capabilityEpoch: 1,
    claimId: 'claim',
    ownerRef: `native-owner:v1:${'a'.repeat(64)}`,
    grantId: 'grant',
    grantVersion: 'v1'
  }
  const intent = {
    schemaVersion: 1,
    intentId: 'intent',
    contractId: 'contract',
    round: 0,
    workflowId: graph.workflowId,
    definitionVersion: published.definition.version,
    executionPlanHash: published.planHash!,
    correlationId: 'correlation',
    roomId: 'room',
    coordinator: {
      actorId: 'studio:managed-agent:coordinator',
      systemId: 'codex',
      sessionId: authorization.sessionId,
      roomBinding: {
        agentId: 'coordinator',
        membershipEpoch: 1,
        capabilityEpoch: 1,
        claimId: 'claim',
        ownerRef: authorization.ownerRef
      }
    },
    executorAgentId: 'executor',
    reviewerAgentId: 'reviewer',
    maxRework: 2,
    idempotencyKey: 'setup',
    createdAt: NOW
  }
  kernel.putGrant({
    schemaVersion: 1,
    grantId: 'grant',
    scope: { kind: 'room', id: 'room' },
    subjectAgentId: 'coordinator',
    actions: ['task.dispatch', 'workflow.advance'],
    status: 'active',
    issuedBy: 'operator',
    issuedAt: NOW,
    versionHash: 'v1'
  })
  const runs = new Map<string, WorkflowRunRecord>()
  const identities = new Map<
    string,
    NonNullable<ReturnType<NativeWorkflowExecutionAuthority['getExecutionIdentity']>>
  >()
  const startPrepared = vi.fn<LegacyNativeWorkflowFixture['startPrepared']>(
    async (input, check) => {
      check?.()
      const definition = adaptWorkflowV2ToV1(input.published.definition, input.plan)
      const run: WorkflowRunRecord = {
        schemaVersion: 1,
        workflowRunId: input.request.workflowRunId,
        correlationId: input.request.correlationId,
        definitionVersion: input.plan.definitionVersion,
        executionPlanHash: input.plan.planHash,
        executionAuthority: 'native_orchestration',
        status: 'running',
        definition,
        nodes: definition.nodes.map((node) => ({
          nodeId: node.id,
          kind: node.kind,
          status: 'queued',
          attempts: 0,
          updatedAt: NOW
        })),
        updatedAt: NOW
      }
      runs.set(run.workflowRunId, run)
      identities.set(run.workflowRunId, {
        nativeRunId: 'native-run',
        correlationId: run.correlationId,
        definitionVersion: input.plan.definitionVersion,
        executionPlanHash: input.plan.planHash
      })
      return run
    }
  )
  const authority = {
    startPrepared,
    get: (id: string) => runs.get(id) ?? null,
    getExecutionIdentity: (id: string) => identities.get(id) ?? null,
    getNodeExecutionIdentity: () => null
  }
  const dispatcher = new WorkflowReviewIntentDispatcher({
    kernel,
    agents: { getManagedAgentInstances: () => agents },
    authority,
    now: () => new Date(NOW)
  })
  const call: Parameters<RoomWorkflowReviewRoundHandler>[0] = {
    request: { contractId: 'contract', round: 0, grantId: 'grant', idempotencyKey: 'dispatch-key' },
    authorization,
    assertCurrent: vi.fn()
  }
  return {
    kernel,
    closeKernel,
    intent,
    dispatcher,
    authority,
    startPrepared,
    call,
    agents,
    identities,
    runs,
    now: NOW
  }
}
