import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { WakeRequest } from '../../shared/agent-studio/collaboration-kernel-types'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { CollaborationWakeCoordinator } from '../collaboration-kernel/collaboration-wake-coordinator'
import { CodexAppServerAdapter } from '../native-session/codex-app-server'
import { CodexToolProtocolPeer } from '../native-session/codex-tool-protocol.fixture'
import { OrchestrationDb } from '../runtime/orchestration/db'
import { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import { hasDurableRoomReply, reconcileRoomNativeWakes } from '../room-v2/room-v2-restart-recovery'
import { LegacyNativeWorkflowFixture } from '../workflow-v2/legacy-native-workflow.fixture'
import { nativeWorkflowOutputPersistence } from '../workflow/native-workflow-output-persistence'
import { WorkflowDataPlane } from './workflow-data-plane'
import { WorkflowV2Compiler } from '../workflow-v2/workflow-v2-compiler'
import {
  HistoricalWorkflowRepository,
  seedHistoricalWorkflowVersion
} from '../workflow-v2/historical-workflow-version.fixture'
import { createBuiltinWorkflowNodeRegistry } from '../workflow-v2/workflow-node-registry'
import { WorkflowReviewIntentDispatcher } from './workflow-review-intent-dispatcher'

const ROUND_TOOL = 'workflow_review_dispatch_round'
const CONTRACT = 'contract'
const GRANT = 'dispatch'
const ROOM = 'room-a'
const COORDINATOR = 'a'

const dirs: string[] = []
const teardown: { close(): void | Promise<void> }[] = []
afterEach(async () => {
  for (const item of teardown.splice(0).toReversed()) {
    await item.close()
  }
  vi.restoreAllMocks()
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function temp(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

function reviewAgents(workspace: string): ManagedAgentInstance[] {
  return [COORDINATOR, 'executor', 'reviewer'].map((id) => ({
    id,
    system: id === 'reviewer' ? 'grok' : 'codex',
    displayName: id,
    workspaceId: 'global-floating-terminal',
    workspacePath: workspace,
    tabId: id,
    createdAt: new Date().toISOString(),
    lastOpenedAt: new Date().toISOString(),
    providerSession: {
      key: id === 'reviewer' ? 'conversation_id' : 'session_id',
      id: `${id}-session`
    },
    providerSessionLifecycle: 'durable'
  }))
}

/**
 * One durable pair of stores plus the production Room runtime and the real review dispatcher bound
 * to the same kernel. The Room side is seeded the way an operator would: room, members and one
 * addressed wake; the grant that authorizes both the wake and the review dispatch is main-issued.
 */
async function composite(workspace: string) {
  const directory = temp('a04-composite-')
  const agents = reviewAgents(workspace)
  const kernel = new HistoricalWorkflowRepository(join(directory, 'kernel.sqlite'))
  teardown.push({ close: () => kernel.close() })
  const peer = new CodexToolProtocolPeer()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: This peer implements the request method exercised by the delivery recovery RPC; unused transport methods are not called.
  const adapter = new CodexAppServerAdapter({ spawnProcess: () => peer as never })
  teardown.push({ close: () => adapter.close() })
  const adapters = new Map<string, NativeSessionAdapter>([['codex', adapter]])
  const db = new OrchestrationDb(join(directory, 'orchestration.sqlite'))
  teardown.push({ close: () => db.close() })
  const dataPlane = new WorkflowDataPlane({
    repository: kernel,
    agents: { getManagedAgentInstances: () => agents },
    now: () => new Date().toISOString()
  })
  const authority = new LegacyNativeWorkflowFixture({
    orchestrationDb: db,
    agents: { getManagedAgentInstances: () => agents },
    nativeSessionAdapters: adapters,
    workflowDataPlane: dataPlane,
    ...nativeWorkflowOutputPersistence({ repository: kernel, dataPlane }),
    now: () => new Date()
  })
  const dispatcher = new WorkflowReviewIntentDispatcher({
    kernel,
    authority,
    agents: { getManagedAgentInstances: () => agents },
    now: () => new Date()
  })
  const published = publishReviewGraph(kernel)
  const runtime = new RoomV2Runtime(directory, { messages: [], agents: [] }, kernel, {
    enableAgentTools: true,
    reviewRound: dispatcher.dispatch,
    adapters,
    coordinator: new CollaborationWakeCoordinator(kernel),
    resolveContext: (agentId) => ({
      provider: agentId === 'reviewer' ? 'grok' : 'codex',
      agentInstanceId: null,
      model: null,
      cwd: workspace,
      ownerRef: `native-owner:v1:${agentId.repeat(64)}`
    })
  })
  teardown.push({ close: () => runtime.close() })
  expect(runtime.getStatus().ready).toBe(true)
  const now = new Date().toISOString()
  runtime.repository.createRoom({
    schemaVersion: 2,
    id: ROOM,
    idempotencyKey: ROOM,
    kind: 'group',
    title: ROOM,
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'owner' },
    createdAt: now,
    updatedAt: now
  })
  for (const agentId of [COORDINATOR, 'executor', 'reviewer']) {
    runtime.repository.putMember({
      schemaVersion: 2,
      roomId: ROOM,
      agentId,
      role: 'member',
      status: 'active',
      joinedAt: now
    })
  }
  kernel.putGrant({
    schemaVersion: 1,
    grantId: 'wake',
    subjectAgentId: COORDINATOR,
    scope: { kind: 'room', id: ROOM },
    actions: ['room.post', 'room.wake'],
    status: 'active',
    issuedBy: 'owner',
    issuedAt: now,
    versionHash: 'v1'
  })
  const event = runtime.repository.appendEvent({
    schemaVersion: 2,
    id: 'initial',
    idempotencyKey: 'initial',
    correlationId: 'initial',
    roomId: ROOM,
    type: 'message',
    actor: { kind: 'operator', id: 'owner' },
    subjectAgentId: COORDINATOR,
    body: 'Run the review round',
    createdAt: now
  }).event
  await runtime.deliver(event)
  const providerWork = () => peer.writes.filter((frame) => frame.method === 'turn/start').length
  return {
    kernel,
    runtime,
    dispatcher,
    authority,
    adapters,
    peer,
    event,
    now,
    agents,
    published,
    directory,
    providerWork
  }
}

/** The same review graph main would publish for a native review run. */
function publishReviewGraph(kernel: HistoricalWorkflowRepository) {
  const task = (id: string) => ({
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
  const graph = {
    schemaVersion: 2 as const,
    workflowId: 'review-plan',
    version: 1,
    lifecycle: 'draft' as const,
    title: 'Review',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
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
  const compiler = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry())
  return seedHistoricalWorkflowVersion({
    repository: kernel,
    compiler,
    definition: graph
  })
}

/** The predicate recovery must consult, not a hand-rolled SQL check. */
function requireDurable(f: Awaited<ReturnType<typeof composite>>, request: WakeRequest) {
  const receipt = f.kernel.getWakeReceipt(request.wakeId)!
  return hasDurableRoomReply(f.runtime.repository, request, receipt)
}

/** The contract names the coordinator binding Room itself minted, never a literal. */
function seedContract(f: Awaited<ReturnType<typeof composite>>) {
  const coordinator = f.runtime.reviewParticipant(ROOM, COORDINATOR)
  const role = (agentId: string, systemId: string) => ({
    actorId: `studio:managed-agent:${agentId}`,
    systemId,
    sessionId: `${agentId}-session`,
    roomBinding: { ...coordinator.roomBinding!, agentId }
  })
  f.kernel.createWorkflowReviewContract({
    contractId: CONTRACT,
    workflowRunId: 'run',
    workflowId: f.published.definition.workflowId,
    roomId: ROOM,
    participants: {
      coordinator,
      executor: role('executor', 'codex'),
      reviewer: role('reviewer', 'grok')
    },
    draftRefId: 'draft',
    createdAt: f.now
  })
  f.kernel.putGrant({
    ...f.kernel.getGrant('wake')!,
    grantId: GRANT,
    actions: ['task.dispatch', 'workflow.advance'],
    constraints: { maxAttempts: 1, maxRoundTrips: 3 }
  })
  return coordinator
}

describe('A04 composite: contract committed but Room reply not durable', () => {
  it('commits the round through the real dispatcher when the coordinator calls the tool', async () => {
    const f = await composite(temp('a04-ws-'))
    seedContract(f)
    const contract = f.kernel.getWorkflowReviewContract(CONTRACT)!
    f.dispatcher.prepare({
      schemaVersion: 1,
      intentId: 'intent-0',
      contractId: CONTRACT,
      round: 0,
      workflowId: contract.workflowId,
      definitionVersion: f.published.definition.version,
      executionPlanHash: f.kernel.getPublishedWorkflowDefinition(
        f.published.definition.workflowId,
        f.published.definition.version
      )!.planHash,
      correlationId: 'correlation',
      roomId: ROOM,
      coordinator: contract.participants.coordinator,
      executorAgentId: 'executor',
      reviewerAgentId: 'reviewer',
      maxRework: 2,
      idempotencyKey: 'setup',
      createdAt: f.now
    })
    const session = f.runtime.repository.getConversationBinding(ROOM, COORDINATOR)!.sessionRef
    const result = await f.peer.call(session, ROUND_TOOL, {
      contractId: CONTRACT,
      grantId: GRANT,
      idempotencyKey: 'dispatch-round-0',
      round: 0
    })
    // The dispatch ran: the round-0 intent now carries main's run binding.
    const intent = f.kernel.getWorkflowReviewIntentByContractRound(CONTRACT, 0)
    expect(intent?.workflowRunId).toBeTruthy()
    // The post-run authority check is not proof of non-dispatch, so the tool reports the round as
    // needing reconciliation rather than claiming a clean success.
    expect(result.success).toBe(false)
    expect(result.contentItems[0].text).toBe('room_review_round_reconcile_required')
  })
})

/**
 * Process death replay: the same stores are reopened from disk, so recovery sees exactly what a
 * crashed main process left behind — no live delivery, no in-memory authority.
 */
async function replayed(directory: string, workspace: string) {
  const { CollaborationKernelRepository } =
    await import('../collaboration-kernel/collaboration-kernel-repository')
  const kernel = new CollaborationKernelRepository(join(directory, 'kernel.sqlite'))
  teardown.push({ close: () => kernel.close() })
  const agents = reviewAgents(workspace)
  const db = new OrchestrationDb(join(directory, 'orchestration.sqlite'))
  teardown.push({ close: () => db.close() })
  const dataPlane = new WorkflowDataPlane({
    repository: kernel,
    agents: { getManagedAgentInstances: () => agents },
    now: () => new Date().toISOString()
  })
  const peer = new CodexToolProtocolPeer()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: This peer implements the request method exercised by the delivery recovery RPC; unused transport methods are not called.
  const adapter = new CodexAppServerAdapter({ spawnProcess: () => peer as never })
  teardown.push({ close: () => adapter.close() })
  const adapters = new Map<string, NativeSessionAdapter>([
    ['codex', adapter],
    ['grok', adapter]
  ])
  const authority = new LegacyNativeWorkflowFixture({
    orchestrationDb: db,
    agents: { getManagedAgentInstances: () => agents },
    nativeSessionAdapters: adapters,
    workflowDataPlane: dataPlane,
    ...nativeWorkflowOutputPersistence({ repository: kernel, dataPlane }),
    now: () => new Date()
  })
  const dispatcher = new WorkflowReviewIntentDispatcher({
    kernel,
    authority,
    agents: { getManagedAgentInstances: () => agents },
    now: () => new Date()
  })
  const runtime = new RoomV2Runtime(directory, { messages: [], agents: [] }, kernel, {
    enableAgentTools: true,
    reviewRound: dispatcher.dispatch,
    adapters,
    coordinator: new CollaborationWakeCoordinator(kernel),
    resolveContext: () => ({
      provider: 'codex',
      agentInstanceId: null,
      model: null,
      cwd: workspace,
      ownerRef: `native-owner:v1:${COORDINATOR.repeat(64)}`
    })
  })
  teardown.push({ close: () => runtime.close() })
  const providerWork = () => peer.writes.filter((frame) => frame.method === 'turn/start').length
  return { kernel, runtime, dispatcher, authority, agents, peer, providerWork }
}

describe('A04 recovery: the round committed but the Room reply never became durable', () => {
  it('records honest-unknown and never re-runs the review round after process death', async () => {
    const f = await composite(temp('a04-ws-'))
    seedContract(f)
    const contract = f.kernel.getWorkflowReviewContract(CONTRACT)!
    f.dispatcher.prepare({
      schemaVersion: 1,
      intentId: 'intent-0',
      contractId: CONTRACT,
      round: 0,
      workflowId: contract.workflowId,
      definitionVersion: f.published.definition.version,
      executionPlanHash: f.kernel.getPublishedWorkflowDefinition(
        contract.workflowId,
        f.published.definition.version
      )!.planHash,
      correlationId: 'correlation',
      roomId: ROOM,
      coordinator: contract.participants.coordinator,
      executorAgentId: 'executor',
      reviewerAgentId: 'reviewer',
      maxRework: 2,
      idempotencyKey: 'setup',
      createdAt: f.now
    })
    const session = f.runtime.repository.getConversationBinding(ROOM, COORDINATOR)!.sessionRef
    await f.peer.call(session, ROUND_TOOL, {
      contractId: CONTRACT,
      grantId: GRANT,
      idempotencyKey: 'dispatch-round-0',
      round: 0
    })
    expect(f.kernel.getWorkflowReviewIntentByContractRound(CONTRACT, 0)?.workflowRunId).toBeTruthy()
    const request = f.kernel
      .listReconciliationWakes()
      .find(
        (entry) => entry.correlation.scope.kind === 'room' && entry.completionOwner === 'room_v2'
      )
    expect(request).toBeTruthy()
    // The Room reply never became durable: the reconciliation predicate must say so.
    expect(requireDurable(f, request!)).toBe(false)
    // Process death: nothing is closed gracefully; the stores are simply reopened from disk.
    const reopened = await replayed(f.directory, temp('a04-ws-'))
    reconcileRoomNativeWakes(reopened.runtime.repository, reopened.kernel, new Date().toISOString())
    const receipt = reopened.kernel.getWakeReceipt(request!.wakeId)
    expect(receipt?.state).toBe('unknown')
    expect(receipt?.reason).toBe('room_native_restart_unconfirmed')
    // Recovery drives no provider turn at all: a resend would have started one.
    expect(reopened.kernel.getWorkflowReviewIntentByContractRound(CONTRACT, 0)?.workflowRunId).toBe(
      f.kernel.getWorkflowReviewIntentByContractRound(CONTRACT, 0)?.workflowRunId
    )
  })
})
