import type { Store } from '../persistence'
import type { CollaborationKernelRuntime } from '../collaboration-kernel/collaboration-kernel-runtime'
import type { WorkflowDataPlane } from '../workflow/workflow-data-plane'
import type { NativeWorkflowExecutionAuthority } from '../workflow-v2/native-workflow-execution-authority'
import type { StudioWorkflowRuns } from '../workflow-v2/studio-workflow-runs'
import type { WorkflowReviewExecutionRouter } from '../workflow/workflow-review-execution-router'
import type { N8nReviewRuntime } from '../workflow-n8n/n8n-review-runtime'
import type { WorkflowReviewIntentDispatcher } from '../workflow/workflow-review-intent-dispatcher'
import type { N8nReviewTaskService } from '../workflow-n8n/n8n-review-task-service'
import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import type { NativeWorkflowRestartReconciliation } from '../workflow-v2/native-workflow-restart-reconciliation'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { ManagedAgentSource } from './studio-orchestration-runtime'
import type { AutomationService } from '../automations/service'

export type StudioOrchestrationOwner = Readonly<{
  attachAutomations?: (service: AutomationService) => void
  collaborationKernel: CollaborationKernelRuntime
  workflowDataPlane: WorkflowDataPlane
  nativeWorkflowAuthority: NativeWorkflowExecutionAuthority
  workflowRuns: StudioWorkflowRuns | null
  reviewExecutionAuthority: WorkflowReviewExecutionRouter
  attachN8nReviewRuntime: (runtime: N8nReviewRuntime) => void
  closeReviewObserver: () => void
  reviewIntents: WorkflowReviewIntentDispatcher
  reviewTasks: N8nReviewTaskService
  /** Attach Room v2 to the owned kernel; repeated calls reuse one Room runtime. */
  ensureRoomV2: () => RoomV2Runtime | null
  currentRoomV2: () => RoomV2Runtime | null
  /** The one restart reconciliation this owner performed. */
  restartReconciliation: NativeWorkflowRestartReconciliation
}>

export type StudioOrchestrationOwnerInput = Readonly<{
  userDataPath: string
  store: ManagedAgentSource & Partial<Pick<Store, 'getProjects' | 'getSettings'>>
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'> &
    Partial<
      Pick<
        OrcaRuntimeService,
        | 'listTerminals'
        | 'onMobileSessionTabsChanged'
        | 'showManagedTerminalWorkspace'
        | 'createManagedWorktree'
        | 'listDetectedManagedWorktrees'
        | 'waitForManagedWorktreeSetup'
      >
    >
}>

export type StudioOrchestrationOwnerSlot = Readonly<{
  acquire: (input: StudioOrchestrationOwnerInput) => StudioOrchestrationOwner | null
  current: () => StudioOrchestrationOwner | null
  release: () => void
}>
