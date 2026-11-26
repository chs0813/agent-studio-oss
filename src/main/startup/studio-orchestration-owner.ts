import { readNativeChatMessages } from '../native-chat/native-chat-workflow-messages'
import { attachStudioTicketWorkspaces } from './studio-ticket-workspace-owner'
import { studioAgentCreationOwner } from '../studio-workspaces/studio-agent-creation-owner'
import { N8nReviewTaskService } from '../workflow-n8n/n8n-review-task-service'
import { n8nReviewTaskWorkspaceServices } from '../workflow-n8n/n8n-review-task-worktree-owner'
import { optionalStudioOrganizationReader } from '../organization/studio-organization-reader'
import { reconcileCompletedWorkflowReviews } from '../workflow/workflow-review-promotion-reconciliation'
import { WorkflowReviewExecutionRouter } from '../workflow/workflow-review-execution-router'
import { N8nWorkflowReviewAuthority } from '../workflow-n8n/n8n-workflow-review-authority'
import { acquireNativeChatMessageQueue } from '../native-chat/native-chat-message-queue-runtime'
import { attachStudioEaselInspection } from './studio-easel-upstream-inspection'
import {
  bindNativeSessionAdapterSettings,
  nativeSessionAdapters
} from '../ipc/native-chat-session-adapters'
import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import { WorkflowDataPlane } from '../workflow/workflow-data-plane'
import { WorkflowReviewIntentDispatcher } from '../workflow/workflow-review-intent-dispatcher'
import { reviewDeliveryHandler } from '../workflow/workflow-review-delivery-handler'
import { NativeWorkflowExecutionAuthority } from '../workflow-v2/native-workflow-execution-authority'
import { studioTicketFeedbackClock } from './studio-ticket-feedback-owner'
import { nativeWorkflowOutputPersistence } from '../workflow/native-workflow-output-persistence'
import { createStudioWorkflowOwner } from './studio-workflow-owner'
import { studioTicketProjectWorkspaceOwner } from '../studio-workspaces/studio-ticket-project-workspace-owner'
import type { AutomationService } from '../automations/service'
import { bindStudioAutomationOwner } from './studio-automation-owner'
import {
  prepareStudioWorkflowAgentSession,
  bindStudioWorkflowSessionStore
} from '../workflow-v2/studio-workflow-agent-sessions'
import type { StudioWorkflowRuns } from '../workflow-v2/studio-workflow-runs'
import { createStudioCollaborationKernel, createStudioRoomV2 } from './studio-orchestration-runtime'

/**
 * Desktop IPC and headless serve share one process owner. A duplicate kernel can
 * close a live repository; a duplicate restart pass can fail work the original
 * authority is still executing. Keep the kernel, data plane and runtime together.
 */
import type {
  StudioOrchestrationOwner,
  StudioOrchestrationOwnerInput,
  StudioOrchestrationOwnerSlot
} from './studio-orchestration-owner-types'
export type {
  StudioOrchestrationOwner,
  StudioOrchestrationOwnerInput,
  StudioOrchestrationOwnerSlot
} from './studio-orchestration-owner-types'

/** One slot owns at most one set of runtimes; acquiring twice returns the same owner. */
export function createStudioOrchestrationOwnerSlot(): StudioOrchestrationOwnerSlot {
  let owner: StudioOrchestrationOwner | null = null
  return {
    current: () => owner,
    acquire: (input) => {
      owner ??= composeStudioOrchestrationOwner(input)
      return owner
    },
    release: () => {
      owner?.closeReviewObserver()
      owner = null
    }
  }
}

const processSlot = createStudioOrchestrationOwnerSlot()

/** Observe the process owner without acquiring or constructing any state. */
export function readStudioOrchestrationOwner(): StudioOrchestrationOwner | null {
  return processSlot.current()
}

/** The process-wide owner shared by the window IPC surface and headless serve. */
export function acquireStudioOrchestrationOwner(
  input: StudioOrchestrationOwnerInput
): StudioOrchestrationOwner | null {
  return processSlot.acquire(input)
}

/** Drop the process owner on quit so a relaunch composes fresh runtimes. */
export function releaseStudioOrchestrationOwner(): void {
  processSlot.release()
}

function composeStudioOrchestrationOwner(
  input: StudioOrchestrationOwnerInput
): StudioOrchestrationOwner | null {
  bindNativeSessionAdapterSettings(
    input.store.getSettings ? () => input.store.getSettings?.() ?? {} : null
  )
  nativeSessionAdapters.startIdleRelease()
  const collaborationKernel = createStudioCollaborationKernel(input.userDataPath)
  if (!collaborationKernel) {
    return null
  }
  const workflowDataPlane = new WorkflowDataPlane({
    repository: collaborationKernel.repository,
    agents: input.store,
    readProviderMessages: readNativeChatMessages
  })
  bindStudioWorkflowSessionStore(input.store)
  let reconcileReviews: (workflowRunId?: string) => void = () => {}
  let workflowRuns: StudioWorkflowRuns | null = null
  const projectWorkspaces = studioTicketProjectWorkspaceOwner(input.store, input.runtime)
  const nativeWorkflowAuthority = new NativeWorkflowExecutionAuthority({
    ...(projectWorkspaces
      ? { verifyExecutionWorkspace: projectWorkspaces.verify.bind(projectWorkspaces) }
      : {}),
    onRunSettled: (workflowRunId) => {
      reconcileReviews(workflowRunId)
      workflowRuns?.observe(workflowRunId)
    },
    prepareAgentSession: (id) =>
      prepareStudioWorkflowAgentSession(input.store, nativeSessionAdapters, id),
    orchestrationDb: input.runtime.getOrchestrationDb(),
    agents: input.store,
    nativeSessionAdapters,
    // Why: the fan-in aggregation executor reads the same data plane the provider
    // turn writes results through, so both must be the process owner's one instance.
    workflowDataPlane,
    ...nativeWorkflowOutputPersistence({
      repository: collaborationKernel.repository,
      dataPlane: workflowDataPlane
    })
  })
  let hasPendingProductFeedback: (() => boolean) | undefined
  const { resolveExecutionWorkspace, prepareTaskWorkspaces, waitForExecutionWorkspaceSetup } =
    n8nReviewTaskWorkspaceServices(input.runtime)
  const n8nReviewAuthority = new N8nWorkflowReviewAuthority({
    resolveExecutionWorkspace,
    waitForExecutionWorkspaceSetup,
    kernel: collaborationKernel.repository,
    agents: input.store,
    adapters: nativeSessionAdapters,
    queue: {
      findManagedRequest: (agentId, key) =>
        acquireNativeChatMessageQueue(nativeSessionAdapters).findManagedRequest(agentId, key),
      findManagedRequestAttempt: (agentId, key, itemId) =>
        acquireNativeChatMessageQueue(nativeSessionAdapters).findManagedRequestAttempt(
          agentId,
          key,
          itemId
        )
    },
    onEvidence: () => reconcileReviews(),
    hasPendingFeedback: () => hasPendingProductFeedback?.() === true
  })
  const reviewExecutionAuthority = new WorkflowReviewExecutionRouter(
    collaborationKernel.repository,
    n8nReviewAuthority,
    nativeWorkflowAuthority
  )
  const reviewIntents = new WorkflowReviewIntentDispatcher({
    kernel: collaborationKernel.repository,
    authority: reviewExecutionAuthority,
    agents: input.store
  })
  let reconcileProductFeedback: (() => Promise<void>) | undefined
  reconcileReviews = (workflowRunId) => {
    try {
      for (const intent of collaborationKernel.repository.listWorkflowReviewIntents()) {
        if (
          intent.workflowRunId &&
          ['claimed', 'uncertain'].includes(intent.status) &&
          reviewExecutionAuthority.getExecutionIdentity(intent.workflowRunId)
        ) {
          reviewIntents.reconcile(intent.intentId)
        }
      }
      for (const outcome of reconcileCompletedWorkflowReviews({
        kernel: collaborationKernel.repository,
        authority: reviewExecutionAuthority,
        dispatcher: reviewIntents,
        workflowRunId
      })) {
        if (outcome.status === 'rejected') {
          console.warn('[workflow] review promotion rejected', outcome)
        }
      }
      void reconcileProductFeedback?.()
    } catch {
      console.warn('[workflow] review promotion reconciliation unavailable')
    }
  }
  // Install the observer before recovery can resume native drives. Run recovery exactly once.
  const restartReconciliation = nativeWorkflowAuthority.reconcileInterruptedRuns()
  // Why this is surfaced and not folded into the failure count: an interrupted provider turn may
  // already have produced output whose receipt can never be reconstructed. Reporting it only as a
  // failure would invite a blind retry, which A08 forbids.
  if (restartReconciliation.uncertainWorkflowRunIds.length > 0) {
    console.warn('[workflow] interrupted provider turns require verification', {
      workflowRunIds: restartReconciliation.uncertainWorkflowRunIds
    })
  }
  reconcileReviews()
  let roomV2: RoomV2Runtime | null = null
  let automations: AutomationService | null = null
  let detachAutomationTicks: (() => void) | null = null
  let automatedRoom: RoomV2Runtime | null = null
  const bindAutomations = () => {
    if (!automations || !roomV2 || automatedRoom === roomV2) {
      return
    }
    detachAutomationTicks?.()
    detachAutomationTicks = bindStudioAutomationOwner(
      automations,
      roomV2,
      input.store,
      workflowRuns
    )
    automatedRoom = roomV2
  }
  const ensureRoomV2 = () => {
    roomV2 ??= createStudioRoomV2(
      input.userDataPath,
      input.store,
      collaborationKernel,
      {
        // Room projects attention; the workflow owner retains execution and approval controls.
        listWorkflowRuns: () => reviewExecutionAuthority.list()
      },
      async (request) => {
        const result = await reviewIntents.dispatch(request)
        // Close the fast-completion race: a run can settle before its intent is dispatched.
        reconcileReviews(result.workflowRunId)
        return result
      },
      reviewDeliveryHandler(reviewIntents),
      () => reviewTasks
    )
    if (roomV2) {
      roomV2.createAgentWithWorkspace ??=
        studioAgentCreationOwner(input.store, input.runtime) ?? undefined
      bindAutomations()
    }
    return roomV2
  }
  const organization = optionalStudioOrganizationReader(input.store)
  const reviewTasks = new N8nReviewTaskService({
    memberQueue: () => acquireNativeChatMessageQueue(nativeSessionAdapters),
    prepareTaskWorkspaces,
    resolveExecutionWorkspace,
    onFeedbackPending: () => n8nReviewAuthority.observeFeedback(),
    ...(organization ? { organization } : {}),
    readResult: (reference) => workflowDataPlane.readProviderResultMaterialization(reference),
    kernel: collaborationKernel.repository,
    dispatcher: reviewIntents,
    authority: reviewExecutionAuthority,
    agents: input.store,
    listProjects: () =>
      input.store.getProjects?.().map((project) => ({
        id: project.id,
        name: project.displayName,
        taskWorkspacePolicy: project.taskWorkspacePolicy
      })) ?? [],
    supportsCoordinatorTools: (agent) =>
      nativeSessionAdapters.get(agent.system)?.supportsTools === true,
    supportsIndependentTasks: (agent) => {
      const adapter = nativeSessionAdapters.get(agent.system)
      return Boolean(adapter?.createSession && adapter.sendWithReceipt)
    },
    room: () => {
      const room = ensureRoomV2()
      if (!room) {
        throw new Error('n8n_review_room_unavailable')
      }
      return room
    }
  })
  const feedbackClock = studioTicketFeedbackClock(() => roomV2, reviewTasks)
  reconcileProductFeedback = feedbackClock.reconcile
  hasPendingProductFeedback = feedbackClock.hasPending
  // Recovery belongs to this process owner, including serve before any desktop page is opened.
  const initialRoom = ensureRoomV2()
  if (initialRoom) {
    attachStudioEaselInspection(initialRoom)
    attachStudioTicketWorkspaces(
      initialRoom,
      input.store,
      collaborationKernel.repository,
      input.runtime,
      projectWorkspaces
    )
  }
  void reconcileProductFeedback()
  workflowRuns = createStudioWorkflowOwner({
    room: initialRoom,
    kernel: collaborationKernel.repository,
    source: input.store,
    native: nativeWorkflowAuthority,
    dataPlane: workflowDataPlane,
    onFeedbackPending: () => n8nReviewAuthority.observeFeedback()
  })
  return {
    collaborationKernel,
    workflowDataPlane,
    nativeWorkflowAuthority,
    workflowRuns,
    attachAutomations: (service) => {
      automations = service
      automatedRoom = null
      ensureRoomV2()
      bindAutomations()
    },
    reviewExecutionAuthority,
    attachN8nReviewRuntime: (runtime) => {
      n8nReviewAuthority.attachRuntime(runtime)
      void reviewTasks.reconcileFeedback()
    },
    closeReviewObserver: () => {
      detachAutomationTicks?.()
      automations?.setStudioActions(null)
      workflowRuns?.close()
      reviewTasks.close()
      n8nReviewAuthority.close()
    },
    reviewIntents,
    reviewTasks,
    ensureRoomV2,
    currentRoomV2: () => roomV2,
    restartReconciliation
  }
}
