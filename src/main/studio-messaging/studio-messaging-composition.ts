import type { RoomOrganizationTaskOwner } from '../room-v2/room-v2-organization-task-tool'
import { activeClaudeAiConnectorGrant } from './studio-claude-ai-connectors'
import { bindStudioClaudeAiConnectorGrantResolver } from '../native-session/studio-session-tool-binding'
import { directMessageApprovalRoom } from './studio-direct-message-approval-room'
import { discussionExtensionHandlers } from './studio-discussion-extensions'
import { StudioApprovalPolicyOwner } from './studio-approval-policy-owner'
import { StudioApprovalDigest } from './studio-approval-digest'
import { StudioExecutionReviews } from './studio-execution-reviews'
import { StudioNativeQueueReviewSource } from './studio-native-queue-review-source'
import type { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { StudioTicketStore } from '../collaboration-kernel/studio-ticket-store'
import { StudioTicketApprovals } from '../studio-tickets/studio-ticket-approvals'
import type { StudioRuntimeParameters } from '../../shared/studio-runtime-parameters'
import { composeDiscussionReports } from './studio-discussion-reports'
import { watchLegacyDirectRooms } from './studio-direct-room-retirement'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { StudioOrganizationReader } from '../../shared/studio-organization-read'
import { bindStudioSessionTools } from '../native-session/studio-session-tool-binding'
import { feishuSupportSessionTools } from '../feishu-support/feishu-support-registry'
import { mentionRouterFor } from '../room-v2/room-v2-mention-grant-requests'
import { RoomV2ProductService } from '../room-v2/room-v2-product-service'
import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import { StudioAgentMessaging } from './studio-agent-messaging'
import { StudioAgentSessionTools } from './studio-agent-session-tools'
import { studioApprovalsFor } from './studio-approval-runtime'
import type { StudioTicketService } from '../studio-tickets/studio-ticket-service'
import type { StudioDirectMessageStore } from '../collaboration-kernel/studio-direct-message-store'
import type { StudioDirectMessageHost } from './studio-direct-message-host'
import { StudioDirectMessages } from './studio-direct-messages'
import { agentRoomBindings } from '../studio-staffing/studio-model-tier-sessions'
import { studioSessionProject, type StudioSessionProjectSource } from './studio-session-project'

/**
 * Agent-opened Rooms and messages, the operator's approval queue, and the tools an Agent has in
 * its own session. All of it rides the Room's repository, grants, `@` routing and delivery.
 */
export function composeStudioMessaging(
  runtime: RoomV2Runtime,
  tickets: StudioTicketService,
  ticketStore: StudioTicketStore,
  organization: StudioOrganizationReader,
  agents: () => readonly ManagedAgentInstance[],
  direct?: {
    store: StudioDirectMessageStore
    host: StudioDirectMessageHost
    limit: () => number
    exemptFromLimit?: (fromAgentId: string, toAgentId: string) => boolean
    queue?: NativeChatMessageQueue
  },
  parameters: () => StudioRuntimeParameters | undefined = () => undefined,
  workspaceSource?: StudioSessionProjectSource,
  memberTasks?: () => RoomOrganizationTaskOwner
): StudioAgentSessionTools {
  const describeAgent = (agentId: string) =>
    agents().find((agent) => agent.id === agentId)?.displayName ?? null
  const rooms = new RoomV2ProductService(runtime.repository, { listAgents: () => [...agents()] })
  let sessionTools: StudioAgentSessionTools
  const extension = discussionExtensionHandlers({
    runtime,
    organization,
    parameters,
    homeRoom: (id) => sessionTools.homeRoomId(id)
  })
  let reports: ReturnType<typeof composeDiscussionReports> | undefined
  let ticketApprovals: StudioTicketApprovals | undefined
  let executionReviews: StudioExecutionReviews | undefined
  const approvals = studioApprovalsFor(runtime.repository, {
    claudeAiConnectorAgent: (id) =>
      agents().some((agent) => agent.id === id && agent.system === 'claude' && !agent.disabled),
    claudeAiConnectorTicket: (id) => ticketStore.get(id),
    ...extension,
    policy: new StudioApprovalPolicyOwner({
      repository: runtime.repository,
      forwardAttempt: (agentId, key) => direct?.host.attempt(agentId, key) ?? null,
      cancelForward: (agentId, key) => {
        const item = direct?.host.attempt(agentId, key)
        if (item?.status === 'queued') {
          direct?.host.release(item)
        }
      },
      organization,
      digest: new StudioApprovalDigest({ repository: runtime.repository, parameters }),
      forwardToPrivate: async (agentId, text, key, requesterId, isCurrent) => {
        if (!direct) {
          throw new Error('studio_approval_private_delivery_unavailable')
        }
        const binding = await direct.host.privateBinding(agentId)
        if (!isCurrent()) {
          return
        }
        return direct.host.send(binding, text, key, {
          kind: 'agent_direct',
          fromAgentId: requesterId,
          fromName: describeAgent(requesterId) ?? requesterId,
          dmId: key,
          direction: 'request'
        })
      }
    }),
    reportTool: (tool, args, agentId) => reports?.execute(tool, args, agentId) ?? null,
    describeAgent,
    deliver: (event, agentId) => runtime.deliver(event, agentId)
  })
  let stopExtensions = () => {}
  const directMessages = direct
    ? new StudioDirectMessages({
        ...direct,
        recordTaskStatus: (row) => memberTasks?.().recordDirectMessageStatus?.(row) ?? false,
        approvals,
        homeRoom: (id) =>
          directMessageApprovalRoom(
            runtime.repository,
            organization(),
            id,
            sessionTools.homeRoomId(id)
          ),
        subscribeTick: (listener) => runtime.automationTicks.subscribeTick(listener),
        subscribeSessionEvents: (listener) => direct.host.subscribeSessionEvents(listener),
        subscribeApprovals: (listener) => runtime.repository.subscribeRoomEvents(null, listener)
      })
    : undefined
  const stopDirectReplies = direct?.queue?.connectDirectMessages(direct.store)
  const stopRetirement = direct
    ? watchLegacyDirectRooms({
        repository: runtime.repository,
        messages: direct.store,
        rooms,
        supported: (id) => direct.host.capability(id).supported
      })
    : () => {}
  const messaging = new StudioAgentMessaging({
    directMessages,
    onClose: () => {
      stopDirectReplies?.()
      stopExtensions()
      reports?.close()
      ticketApprovals?.close()
      executionReviews?.close()
      stopRetirement()
      sessionTools.close()
    },
    repository: runtime.repository,
    rooms: () => rooms,
    grants: {
      issueGrant: (request) => runtime.issueOperatorGrant(request),
      listGrants: (roomId) => runtime.listOperatorGrants(roomId)
    },
    organization,
    route: (message) => mentionRouterFor(runtime.repository)?.(message)
  })
  approvals.agentApprovalRoom = (agentId) => messaging.approvalRoom(agentId)
  const projectForBinding = (binding: NativeSessionBinding) =>
    studioSessionProject(
      binding,
      agents().find((agent) => agent.id === binding.managedAgentId),
      workspaceSource,
      organization().organizationUnits
    )
  sessionTools = new StudioAgentSessionTools({
    memberTasks,
    roomParticipant: (roomId, agentId) => runtime.reviewParticipant(roomId, agentId),
    repository: runtime.repository,
    organization,
    tickets: () => tickets,
    messaging,
    approvals,
    projectForBinding,
    feishu: feishuSupportSessionTools
  })
  reports = composeDiscussionReports({
    repository: runtime.repository,
    organization,
    tickets,
    approvals
  })
  stopExtensions = extension.start(approvals, direct?.host.subscribe.bind(direct.host))
  tickets.messaging = messaging
  tickets.approvals = approvals
  executionReviews = new StudioExecutionReviews({
    ticks: runtime.automationTicks,
    repository: runtime.repository,
    approvals,
    owner: runtime,
    ...(direct?.queue
      ? {
          privateSource: new StudioNativeQueueReviewSource({
            queue: direct.queue,
            repository: runtime.repository,
            homeRoom: (id) => sessionTools.homeRoomId(id),
            projectFor: projectForBinding
          })
        }
      : {})
  })
  tickets.executionReviews = executionReviews
  executionReviews.start()
  if (tickets.requests) {
    ticketApprovals = new StudioTicketApprovals({
      repository: runtime.repository,
      store: ticketStore,
      approvals,
      tickets,
      requests: tickets.requests,
      staffing: () => tickets.staffing
    })
    tickets.ticketApprovals = ticketApprovals
    ticketApprovals.start()
  }
  const unbindConnectorGrant = bindStudioClaudeAiConnectorGrantResolver(
    (agentId) => !!activeClaudeAiConnectorGrant(runtime.repository, ticketStore, agentId)
  )
  studioApprovalsFor(runtime.repository, { claudeAiConnectorClose: unbindConnectorGrant })
  bindStudioSessionTools((binding) => {
    const agent = agents().find((entry) => entry.id === binding.managedAgentId)
    // Only the Agent's own session: a Room session already carries its Room's tools.
    const own =
      agent &&
      agent.system === binding.agent &&
      !agentRoomBindings(runtime.repository, agent.id).some(
        (room) => room.agent === binding.agent && room.sessionId === binding.sessionId
      )
    return own ? sessionTools.resolve(binding) : undefined
  })
  return sessionTools
}
