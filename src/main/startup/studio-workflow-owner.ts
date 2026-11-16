import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { ManagedAgentSource } from './studio-orchestration-runtime'
import type { NativeWorkflowExecutionAuthority } from '../workflow-v2/native-workflow-execution-authority'
import type { WorkflowDataPlane } from '../workflow/workflow-data-plane'
import { nativeSessionAdapters } from '../ipc/native-chat-session-adapters'
import { createStudioOrganizationReader } from '../organization/studio-organization-reader'
import { studioApprovalsFor } from '../studio-messaging/studio-approval-runtime'
import { StudioWorkflowRuns } from '../workflow-v2/studio-workflow-runs'

/** Attach business consumers to the process owner's existing stores, data plane and native runtime. */
export function createStudioWorkflowOwner(input: {
  room: RoomV2Runtime | null
  kernel: CollaborationKernelRepository
  source: ManagedAgentSource
  native: NativeWorkflowExecutionAuthority
  dataPlane: WorkflowDataPlane
  onFeedbackPending?: () => void
}): StudioWorkflowRuns | null {
  const readDirectory = input.source.getManagedAgentDirectory?.bind(input.source)
  if (!input.room?.tickets || !readDirectory) {
    return null
  }
  const owner = new StudioWorkflowRuns({
    kernel: input.kernel,
    tickets: input.room.tickets,
    rooms: input.room.repository,
    organization: createStudioOrganizationReader({
      getManagedAgentDirectory: readDirectory,
      getManagedAgentInstances: () => input.source.getManagedAgentInstances()
    }),
    agents: input.source,
    adapters: nativeSessionAdapters,
    native: input.native,
    approvals: studioApprovalsFor(input.room.repository),
    workflowDataPlane: input.dataPlane
  })
  owner.reconcile()
  const feedback = input.room.tickets.feedback
  if (feedback) {
    feedback.readExecution = (ticketId) => owner.readTicketExecution(ticketId)
    feedback.onPending = input.onFeedbackPending
    feedback.reconcile()
  }
  return owner
}
