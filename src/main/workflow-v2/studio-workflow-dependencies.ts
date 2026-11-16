import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { StudioTicketService } from '../studio-tickets/studio-ticket-service'
import type { StudioOrganizationReader } from '../../shared/studio-organization-read'
import type { NativeWorkflowExecutionAuthority } from './native-workflow-execution-authority'
import type { NativeWorkflowExecutionAuthorityDeps } from './native-workflow-execution-authority-deps'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import type { StudioApprovalQueue } from '../studio-messaging/studio-approval-queue'
import type { WorkflowDataPlane } from '../workflow/workflow-data-plane'

export type StudioWorkflowDependencies = {
  kernel: CollaborationKernelRepository
  tickets: Pick<StudioTicketService, 'open' | 'post' | 'subscribe'> &
    Partial<Pick<StudioTicketService, 'feedback'>>
  organization: StudioOrganizationReader
  agents: NativeWorkflowExecutionAuthorityDeps['agents']
  adapters: NativeWorkflowExecutionAuthorityDeps['nativeSessionAdapters']
  native: NativeWorkflowExecutionAuthority
  rooms: RoomV2Repository
  approvals: StudioApprovalQueue
  workflowDataPlane?: WorkflowDataPlane
  now?: () => Date
}
