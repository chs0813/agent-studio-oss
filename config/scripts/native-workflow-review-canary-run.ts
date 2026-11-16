/** Three-role review run, split from the entry script to keep both readable. */
import { mkdirSync } from 'node:fs'
import {
  createReviewCanaryWatchdog,
  REVIEW_CANARY_MAX_REWORK
} from './native-workflow-review-canary-watchdog'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import type { ManagedAgentInstance } from '../../src/shared/managed-agent-types'
import type { NativeSessionAdapter } from '../../src/shared/native-session-adapter-types'
import { createReviewCanaryCodexAdapter } from './native-workflow-review-canary-codex'
import { GrokAcpSessionAdapter } from '../../src/main/native-session/grok-acp'
import { OrchestrationDb } from '../../src/main/runtime/orchestration/db'
import { RoomV2Repository } from '../../src/main/room-v2/room-v2-repository'
import { WorkflowDataPlane } from '../../src/main/workflow/workflow-data-plane'
import { WorkflowReviewIntentDispatcher } from '../../src/main/workflow/workflow-review-intent-dispatcher'
import { reviewCanaryEvidenceObserver } from './native-workflow-review-canary-reconciliation'
import {
  createReviewCanaryExecution,
  type ReviewCanaryExecution,
  type ReviewCanaryOptions
} from './native-workflow-review-canary-execution'
import { WorkflowV2Compiler } from '../../src/main/workflow-v2/workflow-v2-compiler'
import {
  HistoricalWorkflowRepository,
  seedHistoricalWorkflowVersion
} from '../../src/main/workflow-v2/historical-workflow-version.fixture'
import { createBuiltinWorkflowNodeRegistry } from '../../src/main/workflow-v2/workflow-node-registry'
import {
  appendReviewCanaryMessage,
  openReviewCanaryRoom,
  seedReviewCanaryRoom,
  waitForReviewCanaryDelivery,
  waitForReviewCanaryRoomReply
} from './native-workflow-review-canary-room'
import { reviewCanaryDefinition } from './native-workflow-review-canary-support'
import { createReviewCanaryRoleSessions } from './native-workflow-review-canary-role-sessions'
import { readVerifiedReviewCanarySuccess } from './native-workflow-review-canary-artifact'
import { runReviewCanaryRework } from './native-workflow-review-canary-rework'
import { waitForReviewCanaryPromotion } from './native-workflow-review-canary-promotion'
import { deliverReviewCanaryContract } from './native-workflow-review-canary-delivery'
import { dispatchReviewCanaryIntent } from './native-workflow-review-canary-dispatch'
import { reviewDeliveryHandler } from '../../src/main/workflow/workflow-review-delivery-handler'

const WORKFLOW_ID = 'review-canary'

export async function runReviewCanary(
  directory: string,
  models: { coordinatorModel: string | null; reviewerModel: string },
  options: ReviewCanaryOptions
): Promise<ReturnType<typeof readVerifiedReviewCanarySuccess> | null> {
  mkdirSync(directory, { recursive: true })
  const runId = Date.now()
  const roomId = `review-room-${runId}`
  const { coordinatorId, executorId, reviewerId } = options

  const adapters = new Map<string, NativeSessionAdapter>([
    [
      'codex',
      await createReviewCanaryCodexAdapter({
        directory,
        model: models.coordinatorModel,
        workspaceWrite: options.workspaceWrite === true
      })
    ],
    [
      'grok',
      new GrokAcpSessionAdapter({
        requestTimeoutMs: 180_000,
        // Artifact verdicts need the original workspace permissions; text-only probes stay read-only.
        sandboxProfile: options.workspaceWrite ? undefined : 'read-only'
      })
    ]
  ])
  const kernel = new HistoricalWorkflowRepository(join(directory, 'kernel.sqlite'))
  const orchestrationDb = new OrchestrationDb(join(directory, 'orchestration.sqlite'))
  const repository = new RoomV2Repository(join(directory, 'rooms.sqlite'))
  const toolCalls: { agentId: string; tool: string }[] = []
  let dispatchDeliveryStatus: string | null = null
  let promotionError: string | null = null
  const agents: { current: ManagedAgentInstance[] } = { current: [] }
  const store = { getManagedAgentInstances: () => agents.current }
  let execution: ReviewCanaryExecution | undefined

  const close = async () => {
    await execution?.close()
    await Promise.all([...adapters.values()].map((adapter) => adapter.close()))
    orchestrationDb.close()
    kernel.close()
    repository.close()
  }

  const watchdog = createReviewCanaryWatchdog({
    businessTask: options.businessTask === true,
    onTimeout: () => void close().finally(() => process.exit(1))
  })

  try {
    const { coordinatorSessionId, agents: roleAgents } = await createReviewCanaryRoleSessions({
      adapters,
      directory,
      coordinatorId,
      executorId,
      reviewerId,
      existingAgents: options.existingAgents,
      ...models
    })
    agents.current = roleAgents

    await adapters.get('codex')!.send!(
      {
        agent: 'codex',
        sessionId: coordinatorSessionId,
        managedAgentId: coordinatorId,
        cwd: directory
      },
      'Reply with the single word READY.'
    )

    const dataPlane = new WorkflowDataPlane({ repository: kernel, agents: store })
    let authority!: ReviewCanaryExecution['authority']
    let dispatcher!: WorkflowReviewIntentDispatcher
    execution = await createReviewCanaryExecution(
      {
        directory,
        orchestrationDb,
        kernel,
        agents: store,
        adapters,
        dataPlane,
        onEvidence: reviewCanaryEvidenceObserver({
          kernel,
          getAuthority: () => authority,
          getDispatcher: () => dispatcher,
          onError: (error) => {
            promotionError = error
          }
        })
      },
      options.executionEngine
    )
    authority = execution.authority
    dispatcher = new WorkflowReviewIntentDispatcher({
      kernel,
      authority,
      agents: store
    })

    const definition = reviewCanaryDefinition({
      workflowId: WORKFLOW_ID,
      executorAgentId: executorId,
      reviewerAgentId: reviewerId,
      businessTask: options.businessTask === true,
      ...(options.injectedRequirement ? { injectedRequirement: options.injectedRequirement } : {})
    })
    const published = seedHistoricalWorkflowVersion({
      repository: kernel,
      compiler: new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry()),
      definition
    })

    const room = openReviewCanaryRoom({
      repository,
      kernel,
      adapters,
      agents,
      reviewRound: (input) => dispatcher.dispatch(input),
      reviewDelivery: reviewDeliveryHandler(dispatcher),
      onToolFailure: (error) => {
        promotionError = error
      },
      toolCalls
    })
    const { delivery } = room
    const contextDeadline = Date.now() + 60_000
    let coordinatorContext = room.resolveContext(coordinatorId)
    while (!coordinatorContext && Date.now() < contextDeadline) {
      await delay(1_000)
      coordinatorContext = room.resolveContext(coordinatorId)
    }
    if (!coordinatorContext?.ownerRef) {
      throw new Error('canary_coordinator_native_owner_unavailable')
    }

    const { grantId } = seedReviewCanaryRoom({
      repository,
      kernel,
      roomId,
      memberIds: [coordinatorId, executorId, reviewerId],
      coordinatorId
    })

    const contractId = `review-contract-${runId}`
    const send = (body: string, id: string, subject: string = coordinatorId) =>
      appendReviewCanaryMessage({ repository, roomId, body, id, subject })

    const warmupEvent = send(
      'Reply with the single word READY. Do not call any tool.',
      `review-warmup-${runId}`
    )
    await delivery.deliver(warmupEvent)
    await waitForReviewCanaryDelivery({
      repository,
      eventId: warmupEvent.id,
      timeoutMs: 180_000
    })
    const claim = repository.getConversationCreation(roomId, coordinatorId)
    const binding = repository.getConversationBinding(roomId, coordinatorId)
    if (!claim?.context.ownerRef || !binding) {
      throw new Error('canary_coordinator_owner_ref_unavailable')
    }

    const intentId = `review-intent-${runId}`
    dispatcher.prepare({
      schemaVersion: 1,
      intentId,
      contractId,
      round: 0,
      workflowId: WORKFLOW_ID,
      definitionVersion: published.definition.version,
      executionPlanHash: published.planHash!,
      correlationId: `review-correlation-${runId}`,
      roomId,
      coordinator: {
        actorId: `studio:managed-agent:${coordinatorId}`,
        systemId: 'codex',
        sessionId: binding.sessionRef,
        roomBinding: {
          agentId: coordinatorId,
          membershipEpoch: binding.membershipEpoch ?? 0,
          capabilityEpoch: binding.capabilityEpoch,
          claimId: claim.claimId,
          ownerRef: claim.context.ownerRef
        }
      },
      executorAgentId: executorId,
      reviewerAgentId: reviewerId,
      maxRework: REVIEW_CANARY_MAX_REWORK,
      idempotencyKey: intentId,
      createdAt: new Date().toISOString()
    })

    const dispatch = await dispatchReviewCanaryIntent({
      delivery,
      waitForReply: (event) => waitForReviewCanaryRoomReply(repository, event.id),
      send,
      toolCalls,
      coordinatorId,
      contractId,
      grantId,
      runId,
      intentId
    })

    const promoted = await waitForReviewCanaryPromotion({
      kernel,
      contractId,
      getPromotionError: () => promotionError,
      getNativeStatus: (id) => authority.get(id)?.status,
      onPoll: () => {
        dispatchDeliveryStatus = repository.listDeliveries(dispatch.event.id)[0]?.status ?? null
      }
    })

    const rework = await runReviewCanaryRework({
      kernel,
      dispatcher,
      delivery,
      send,
      contractId,
      intentId,
      grantId,
      runId,
      toolName: dispatch.toolName,
      promoted,
      requireRework: options.businessTask === true && Boolean(options.injectedRequirement?.trim()),
      getNativeStatus: (id) => authority.get(id)?.status,
      getPromotionError: () => promotionError
    })

    const contract = await deliverReviewCanaryContract({
      kernel,
      delivery,
      waitForReply: (event) => waitForReviewCanaryRoomReply(repository, event.id),
      send,
      toolCalls,
      coordinatorId,
      contractId,
      grantId,
      runId
    })
    const result = readVerifiedReviewCanarySuccess({
      authority,
      orchestrationDb,
      executionArtifacts: execution.executionArtifacts,
      workflowArtifacts: kernel,
      workflowRunId: contract.workflowRunId,
      workingDirectory: directory,
      expectedDraft: dispatcher.readVerdictEvidence(rework.acceptedIntentId).draftValue,
      contract,
      summary: {
        contractStatus: contract.status,
        reviewToolCalls: dispatch.count,
        nativeRunStatus: authority.get(contract.workflowRunId)?.status ?? null,
        reworkRounds: rework.reworkRounds,
        round0DraftRefId: rework.round0DraftRefId,
        round1DraftRefId: rework.round1DraftRefId
      }
    })
    console.log(JSON.stringify(result))
    return result
  } catch (error) {
    watchdog.reportFailure({ error, promotionError, dispatchDeliveryStatus, toolCalls })
    process.exitCode = 1
    return null
  } finally {
    clearTimeout(watchdog.timer)
    await close()
  }
}
