import { recordTicketDirectStatus } from './n8n-ticket-member-direct-status'
import type { StudioDirectMessage } from '../../shared/studio-direct-message'
import { createN8nReviewTask } from './n8n-review-task-create'
import {
  readN8nReviewTaskOptions,
  type N8nReviewTaskOptionsSource
} from './n8n-review-task-options'
import { randomUUID } from 'node:crypto'
import type { N8nReviewTaskOptions } from '../../shared/workflow-n8n-review-task'
import type { WorkflowReviewDispatchIntent } from '../../shared/agent-studio/workflow-review-intent'
import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { WorkflowReviewIntentDispatcher } from '../workflow/workflow-review-intent-dispatcher'
import type { WorkflowReviewExecutionReader } from '../workflow/workflow-review-execution-reader'
import { RoomV2ProductService } from '../room-v2/room-v2-product-service'
import { WakeReceiptSchema } from '../../shared/agent-studio/collaboration-kernel-types'
import {
  readN8nReviewTaskView,
  reviewTaskNotification,
  requireN8nReviewTask,
  reviewTaskFeedbackError
} from './n8n-review-task-feedback'
import {
  assertN8nReviewTaskNotificationAuthority,
  type N8nReviewTaskAgentAdmission
} from './n8n-review-task-admission'
import {
  notifyOrganizationTaskFeedback,
  hasPendingOrganizationTaskFeedback
} from './n8n-review-task-feedback-routing'
import type { StudioOrganizationReader } from '../../shared/studio-organization-read'
import type { ResolveN8nReviewWorkspace } from './n8n-review-execution-workspace'
import type { PrepareN8nReviewTaskWorkspaces } from './n8n-review-task-workspaces'
import { createTicketMemberTask } from './n8n-ticket-member-task-create'
import type { TicketTaskHost } from '../workflow/workflow-review-ticket-dispatch'
import { reviewTicketMemberTask } from './n8n-ticket-member-task-review'
import { notifyTicketMemberTask } from './n8n-ticket-member-task-feedback'
import {
  messageTicketMemberTask,
  authorizeTicketMember,
  type TicketMessageCaller
} from './n8n-ticket-member-messages'
import type { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'
import { recoverTicketMessageMerges } from './n8n-ticket-member-message-merge'
import { reconcileTicketMemberFollowups } from './n8n-ticket-member-followups'

type Room = Pick<
  RoomV2Runtime,
  'repository' | 'reviewParticipant' | 'listOperatorGrants' | 'issueOperatorGrant'
> & {
  deliver(event: unknown, targetAgentId?: string): Promise<unknown>
  hasActiveDelivery?(roomId: string, agentId: string): boolean
}
export type N8nReviewTaskDependencies = Omit<N8nReviewTaskOptionsSource, 'room'> & {
  memberQueue?: () => Pick<
    NativeChatMessageQueue,
    'list' | 'enqueueManagedRequest' | 'cancelQueued' | 'readFinal'
  > &
    Partial<Pick<NativeChatMessageQueue, 'appendToActiveTurn' | 'listActivity'>>
  kernel: CollaborationKernelRepository
  dispatcher: WorkflowReviewIntentDispatcher
  authority: WorkflowReviewExecutionReader & { assertAdmissionAvailable?: () => Promise<void> }
  room(): Room
  now?: () => Date
  onFeedbackPending?: () => void
  organization?: StudioOrganizationReader
  readResult?: (reference: unknown) => string | null
  resolveExecutionWorkspace?: ResolveN8nReviewWorkspace
  prepareTaskWorkspaces?: PrepareN8nReviewTaskWorkspaces
}

/** Product wiring over the existing intent, native Room delivery and n8n execution owners. */
export class N8nReviewTaskService {
  private busy = false
  private pending = false
  private closed = false
  private readonly errors = new Map<string, string>()
  constructor(private readonly deps: N8nReviewTaskDependencies) {
    recoverTicketMessageMerges(deps)
  }

  options(): N8nReviewTaskOptions {
    return readN8nReviewTaskOptions(this.deps)
  }

  list() {
    return this.deps.kernel
      .listWorkflowReviewIntents()
      .filter((i) => i.round === 0 && i.n8nTask)
      .map((intent) => this.view(intent))
  }

  get(input: unknown) {
    return this.view(requireN8nReviewTask(this.deps.kernel, input))
  }

  create(input: unknown) {
    return this.createTask(input)
  }

  /** Only the authenticated native host supplies admission; this route never issues grants. */
  createFromAgent(input: unknown, admission: N8nReviewTaskAgentAdmission) {
    return this.createTask(input, admission)
  }

  async createFromTicket(input: unknown, host: TicketTaskHost) {
    const task = await createTicketMemberTask(this.deps, input, host)
    this.deps.onFeedbackPending?.()
    return this.view(task)
  }

  async reviewMemberTask(input: unknown, host: TicketTaskHost) {
    const initial = await reviewTicketMemberTask(this.deps, input, host)
    await reconcileTicketMemberFollowups(this.deps, initial)
    this.deps.onFeedbackPending?.()
    return this.view(initial)
  }

  async messageMemberTask(input: unknown, caller: TicketMessageCaller) {
    return this.view(await messageTicketMemberTask(this.deps, input, caller))
  }

  recordDirectMessageStatus(message: StudioDirectMessage) {
    return recordTicketDirectStatus(this.deps, message)
  }

  getForMember(input: unknown, caller: TicketMessageCaller) {
    const initial = requireN8nReviewTask(this.deps.kernel, input)
    authorizeTicketMember(this.deps, initial, caller)
    return this.view(initial)
  }

  private async createTask(input: unknown, admission?: N8nReviewTaskAgentAdmission) {
    const task = await createN8nReviewTask(this.deps, input, admission, async (saved) => {
      try {
        await this.notify(saved)
      } catch (error) {
        this.captureError(saved.contractId, error)
      }
    })
    return this.view(task)
  }

  async resume(input: unknown) {
    const initial = requireN8nReviewTask(this.deps.kernel, input)
    await this.deps.authority.assertAdmissionAvailable?.()
    await this.notify(initial, true)
    return this.view(initial)
  }

  /** Called by the existing evidence observer, including recovery; Room owns wake deduplication. */
  close() {
    this.closed = true
  }
  hasPendingFeedback() {
    return (
      !this.closed &&
      (this.deps.kernel
        .listWorkflowReviewIntents()
        .some(
          (intent) =>
            intent.ticketTask &&
            intent.ticketState &&
            (['running', 'waiting_followup', 'awaiting_lead', 'failed'].includes(
              intent.ticketState.phase
            ) ||
              intent.ticketState.notes?.some(
                (note) => note.status === 'cancelled' && !note.notificationId
              ))
        ) ||
        hasPendingOrganizationTaskFeedback(this.deps))
    )
  }

  async reconcileFeedback() {
    if (this.closed) {
      return
    }
    if (this.busy) {
      this.pending = true
      return
    }
    this.busy = true
    try {
      do {
        this.pending = false
        for (const initial of this.deps.kernel
          .listWorkflowReviewIntents()
          .filter((i) => i.round === 0 && i.n8nTask)) {
          if (this.closed) {
            return
          }
          try {
            if (!this.closed) {
              await this.notify(initial)
            }
          } catch (error) {
            this.captureError(initial.contractId, error)
          }
        }
      } while (this.pending && !this.closed)
    } finally {
      this.busy = false
    }
  }

  private captureError(contractId: string, error: unknown) {
    this.errors.set(contractId, reviewTaskFeedbackError(error))
  }

  private view(initial: WorkflowReviewDispatchIntent) {
    return readN8nReviewTaskView(this.deps, initial, this.errors.get(initial.contractId) ?? null)
  }

  private async notify(initial: WorkflowReviewDispatchIntent, operatorRetry = false) {
    if (this.closed) {
      throw new Error('n8n_review_tasks_closed')
    }
    if (initial.ticketTask) {
      await notifyTicketMemberTask(this.deps, initial)
      this.errors.delete(initial.contractId)
      return
    }
    const notification = reviewTaskNotification(this.deps, initial)
    if (!notification) {
      await notifyOrganizationTaskFeedback(this.deps, initial)
      this.errors.delete(initial.contractId)
      return
    }
    const room = this.deps.room()
    if (
      notification.wake &&
      room.hasActiveDelivery?.(initial.roomId, initial.coordinator.roomBinding.agentId)
    ) {
      return
    }
    assertN8nReviewTaskNotificationAuthority(room, initial)
    const product = new RoomV2ProductService(room.repository, {
      listAgents: () => this.deps.agents.getManagedAgentInstances()
    })
    const event = product.appendOperatorMessage({
      roomId: initial.roomId,
      body: notification.body,
      ...(notification.wake ? { targetAgentId: initial.coordinator.roomBinding.agentId } : {}),
      idempotencyKey:
        operatorRetry && notification.wake
          ? `${notification.key}:${randomUUID()}`
          : notification.key
    })
    if (notification.wake) {
      const receipt = WakeReceiptSchema.safeParse(
        await room.deliver(event, initial.coordinator.roomBinding.agentId)
      )
      if (
        !receipt.success ||
        ['failed', 'rejected', 'expired', 'cancelled', 'unknown'].includes(receipt.data.state)
      ) {
        throw new Error('n8n_review_notification_unverifiable')
      }
    }
    await notifyOrganizationTaskFeedback(this.deps, initial)
    this.errors.delete(initial.contractId)
  }
}
