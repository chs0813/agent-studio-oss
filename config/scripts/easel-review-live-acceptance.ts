/** Real Easel preparation through the original product review owner; no app install or publishing. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { WorkflowReviewReportSchema } from '../../src/shared/agent-studio/workflow-review-draft-reference'
import { CollaborationKernelRepository } from '../../src/main/collaboration-kernel/collaboration-kernel-repository'
import { OrchestrationDb } from '../../src/main/runtime/orchestration/db'
import { RoomV2Repository } from '../../src/main/room-v2/room-v2-repository'
import { RoomV2ProductService } from '../../src/main/room-v2/room-v2-product-service'
import { RoomV2OperatorGrants } from '../../src/main/room-v2/room-v2-operator-grants'
import { RoomV2EventSchema } from '../../src/shared/room-v2-types'
import { WorkflowDataPlane } from '../../src/main/workflow/workflow-data-plane'
import { WorkflowReviewIntentDispatcher } from '../../src/main/workflow/workflow-review-intent-dispatcher'
import { reviewDeliveryHandler } from '../../src/main/workflow/workflow-review-delivery-handler'
import { N8nReviewTaskService } from '../../src/main/workflow-n8n/n8n-review-task-service'
import { GrokAcpSessionAdapter } from '../../src/main/native-session/grok-acp'
import type { NativeSessionAdapter } from '../../src/shared/native-session-adapter-types'
import type { ManagedAgentInstance } from '../../src/shared/managed-agent-types'
import { easelWorkflowResultSchemas } from '../../src/shared/media/easel-workflow-recipes'
import { createReviewCanaryCodexAdapter } from './native-workflow-review-canary-codex'
import { readReviewCanaryRoster } from './native-workflow-review-canary-roster'
import { createReviewCanaryRoleSessions } from './native-workflow-review-canary-role-sessions'
import { createN8nReviewCanaryExecution } from './n8n-review-canary-execution'
import { reviewCanaryEvidenceObserver } from './native-workflow-review-canary-reconciliation'
import {
  openReviewCanaryRoom,
  waitForReviewCanaryDelivery
} from './native-workflow-review-canary-room'
import { verifyReviewCanaryArtifact } from './native-workflow-review-canary-artifact'
import { recipesScenario } from './easel-recipes-workflow-scenario.mjs'
import { REVIEW_CANARY_BUSINESS_TIMEOUT_MS } from './native-workflow-review-canary-watchdog'

const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex')
const originalRoster = process.env.ORCA_A04_AGENT_PROFILE
assert(originalRoster, 'Require the existing three-role test pool, never create test identities')
const rosterHash = hash(originalRoster)
const ids = {
  coordinatorId: 'installed-codex-ui-seed',
  executorId: 'installed-project-owner-ui-seed',
  reviewerId: 'installed-grok-ui-seed'
}
const existingAgents = readReviewCanaryRoster(originalRoster, {
  ...ids,
  workspaceWrite: true
})
const base = resolve('node_modules/.cache/easel-recipes')
mkdirSync(base, { recursive: true })
const directory = mkdtempSync(join(base, 'review-live-'))
writeFileSync(join(base, 'review-live-pointer.json'), JSON.stringify({ directory }), {
  mode: 0o600
})
await recipesScenario.prepare(directory)
const task = easelWorkflowResultSchemas[1].parse(
  JSON.parse(readFileSync(join(directory, 'prepared-recipe.json'), 'utf8')).value
)
assert(task.reviewDraft, 'Original complete review preset must fit the existing API budget')
assert.equal(task.id, 'content-preflight')
const sourceHash = hash(join(directory, 'inputs/draft.md'))
// Only the independent reviewer receives this extra audit requirement; rejection is not simulated.
const auditRequirement =
  '交付body须逐字包含「课程价格299元仍属给定材料，未核验平台页面。」并解释为什么不能把给定原稿当作实时平台事实。' +
  '缺少该审计说明时请退回，给出执行岗位可落实的修改意见；不能替执行岗位补写。'
const adapters = new Map<string, NativeSessionAdapter>([
  ['codex', await createReviewCanaryCodexAdapter({ directory, model: null, workspaceWrite: true })],
  ['grok', new GrokAcpSessionAdapter({ requestTimeoutMs: 180000, sandboxProfile: 'read-only' })]
])
const kernel = new CollaborationKernelRepository(join(directory, 'kernel.sqlite'))
const orchestrationDb = new OrchestrationDb(join(directory, 'orchestration.sqlite'))
const rooms = new RoomV2Repository(join(directory, 'rooms.sqlite'))
const agents: { current: ManagedAgentInstance[] } = { current: [] }
const store = { getManagedAgentInstances: () => agents.current }
const calls: { agentId: string; tool: string }[] = []
const failures: string[] = []
let execution: Awaited<ReturnType<typeof createN8nReviewCanaryExecution>> | undefined
let dispatcher: WorkflowReviewIntentDispatcher | undefined
let tasks: N8nReviewTaskService | undefined
let accepted: unknown
try {
  const sessions = await createReviewCanaryRoleSessions({
    adapters,
    directory,
    ...ids,
    coordinatorModel: null,
    reviewerModel: 'agent-gateway-auto',
    existingAgents
  })
  agents.current = sessions.agents
  await adapters
    .get('codex')
    ?.send?.(
      { agent: 'codex', sessionId: sessions.coordinatorSessionId, cwd: directory },
      'Reply READY. Do not call any tool.'
    )
  const observe = reviewCanaryEvidenceObserver({
    kernel,
    getAuthority: () => execution?.authority,
    getDispatcher: () => dispatcher,
    onError: (code) => failures.push(code)
  })
  execution = await createN8nReviewCanaryExecution({
    directory,
    kernel,
    orchestrationDb,
    agents: store,
    adapters,
    dataPlane: new WorkflowDataPlane({ repository: kernel, agents: store }),
    onEvidence: (runId) => {
      observe(runId)
      void tasks?.reconcileFeedback()
    }
  })
  dispatcher = new WorkflowReviewIntentDispatcher({
    kernel,
    authority: execution.authority,
    agents: store
  })
  const room = openReviewCanaryRoom({
    repository: rooms,
    kernel,
    adapters,
    agents,
    reviewRound: (input) => {
      assert(dispatcher)
      return dispatcher.dispatch(input)
    },
    reviewDelivery: reviewDeliveryHandler(dispatcher),
    toolCalls: calls,
    onToolFailure: (code) => failures.push(code)
  })
  const product = new RoomV2ProductService(rooms, { listAgents: () => agents.current })
  const created = product.createRoom({
    title: 'Isolated Easel review acceptance',
    memberAgentIds: Object.values(ids),
    idempotencyKey: `easel-review-room:${directory}`,
    defaultPolicy: 'mention_only'
  }).room
  const warmup = product.appendOperatorMessage({
    roomId: created.id,
    body: 'Reply READY. Do not call any tool.',
    targetAgentId: ids.coordinatorId,
    idempotencyKey: 'easel-review-warmup'
  })
  await room.delivery.deliver(warmup)
  await waitForReviewCanaryDelivery({ repository: rooms, eventId: warmup.id, timeoutMs: 180000 })
  const grants = new RoomV2OperatorGrants(rooms, kernel)
  tasks = new N8nReviewTaskService({
    kernel,
    dispatcher,
    authority: execution.authority,
    listAgents: () => agents.current,
    listProjects: () => [{ id: 'easel-fixture-project', name: 'Easel fixture' }],
    supportsCoordinatorTools: (agent) => agent.system === 'codex',
    room: () => ({
      repository: rooms,
      reviewParticipant: room.reviewParticipant,
      listOperatorGrants: (id) => grants.list(id),
      issueOperatorGrant: (input) => grants.issue(input),
      deliver: (event) => room.delivery.deliver(RoomV2EventSchema.parse(event))
    })
  })
  const createdTask = await tasks.create({
    ...task.reviewDraft,
    reviewCriteria: `${task.reviewDraft.reviewCriteria}\n${auditRequirement}`,
    projectId: 'easel-fixture-project',
    roomId: created.id,
    coordinatorAgentId: ids.coordinatorId,
    executorAgentId: ids.executorId,
    reviewerAgentId: ids.reviewerId,
    maxRework: 2,
    authorizeCoordinator: true,
    idempotencyKey: `easel-review-task:${directory}`
  })
  writeFileSync(join(directory, 'task-created.json'), JSON.stringify(createdTask, null, 2))
  const deadline = Date.now() + REVIEW_CANARY_BUSINESS_TIMEOUT_MS
  while (Date.now() < deadline) {
    observe()
    await tasks.reconcileFeedback()
    const view = tasks.list().find((item) => item.contractId === createdTask.contractId)
    const contract = kernel.getWorkflowReviewContract(createdTask.contractId)
    writeFileSync(
      join(directory, 'latest-observation.json'),
      JSON.stringify({ view, contract, calls, failures }, null, 2)
    )
    assert.equal(
      failures.length,
      0,
      `Original review owner rejected evidence: ${failures.join(',')}`
    )
    assert(!view?.error, `Original product owner error: ${view?.error}`)
    assert(
      !['failed', 'blocked', 'cancelled'].includes(view?.runStatus ?? ''),
      'Original run failed; do not retry it'
    )
    if (contract?.status === 'delivered') {
      assert(view?.workflowRunId)
      const intent = kernel
        .listWorkflowReviewIntents()
        .find((item) => item.workflowRunId === view.workflowRunId)
      assert(intent)
      assert(
        intent.round >= 1 && intent.round <= 2,
        'Require actual independent rejection and revision; acceptance resets pending rework'
      )
      const draft = WorkflowReviewReportSchema.parse(
        dispatcher.readVerdictEvidence(intent.intentId).draftValue
      )
      const artifact = verifyReviewCanaryArtifact({
        artifactRefs: execution.executionArtifacts?.read(view.workflowRunId, 'executor'),
        workingDirectory: directory,
        fileName: draft.artifactPath,
        expectedDraft: draft
      })
      assert.equal(contract.acceptedArtifact?.sha256, artifact.actualSha256)
      assert(
        kernel.getArtifactMetadata(artifact.durableRefId),
        'Accepted artifact must be registered'
      )
      assert(draft.body.includes('课程价格299元仍属给定材料，未核验平台页面。'))
      const outputs = recipesScenario.verify(directory)
      assert.equal(hash(join(directory, 'inputs/draft.md')), sourceHash)
      accepted = {
        view,
        contract,
        artifact,
        outputs,
        reworkRounds: intent.round,
        calls,
        failures,
        directory,
        evidence: 'real-original-product-n8n-multi-role'
      }
      break
    }
    await delay(1000)
  }
  assert(
    accepted,
    'Original multi-role review deadline elapsed; inspect same owned run, never blind replay'
  )
  writeFileSync(join(directory, 'result.json'), JSON.stringify(accepted, null, 2))
} finally {
  tasks?.close()
  await execution?.close()
  await Promise.all([...adapters.values()].map((adapter) => adapter.close()))
  rooms.close()
  orchestrationDb.close()
  kernel.close()
  assert.equal(
    hash(originalRoster),
    rosterHash,
    'Existing test configuration must remain unchanged'
  )
  writeFileSync(
    join(directory, 'closed.json'),
    JSON.stringify({ closed: true, rosterUnchanged: true })
  )
}
console.log(JSON.stringify({ directory, status: 'accepted' }))
