import {
  departmentNames,
  type StudioOrganizationReader
} from '../../shared/studio-organization-read'
import { discussionReviewer } from '../../shared/studio-discussion-reviewer'
import { captureStudioPermissions } from '../studio-messaging/studio-tool-permissions'
import type { RoomModeDefaults } from '../../shared/room-v2-mode-defaults'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { RoomV2DiscussionRounds } from './room-v2-discussion-rounds'
import { RoomV2MentionRouting } from './room-v2-mention-routing'
import { registerMentionRouter } from './room-v2-mention-grant-requests'
import { registerRoomMentionApprovals } from './room-v2-mention-approval'
import { studioApprovalsFor } from '../studio-messaging/studio-approval-runtime'
import { StudioApprovalPolicyOwner } from '../studio-messaging/studio-approval-policy-owner'
import type { RoomV2NativeDelivery } from './room-v2-native-delivery'
import type { RoomAgentNameResolver, RoomPeerNameResolver } from './room-v2-native-turn-text'
import type { RoomV2Repository } from './room-v2-repository'

/**
 * What follows a committed Room reply, for every agent system: an answer goes back to its
 * asker, `@` names in group mode ask those members, and in discussion mode a finished round
 * opens the next one.
 */
export function composeRoomConversationFlow(deps: {
  repository: RoomV2Repository
  kernel: CollaborationKernelRepository
  describeAgent?: RoomAgentNameResolver
  defaults: () => RoomModeDefaults
  organization?: StudioOrganizationReader
  departments?: () => readonly string[]
  reviewer?: (moderatorId: string) => string | null
  delivery: () => RoomV2NativeDelivery
  acceptAnswer: (event: RoomV2Event) => void
  issueGrant?: (input: unknown) => unknown
}): {
  discussion: RoomV2DiscussionRounds
  replyCommitted: (event: RoomV2Event) => void
  onConversationIdle: () => void
  describePeers?: RoomPeerNameResolver
} {
  const mentions = deps.describeAgent
    ? new RoomV2MentionRouting({
        repository: deps.repository,
        kernel: deps.kernel,
        describeAgent: deps.describeAgent,
        requiresPermissionReceipt: (reply) =>
          !!deps.organization &&
          captureStudioPermissions(deps.organization(), reply.actor.id).roles.some(
            (role) => role.permissions?.['room.mention_all'] !== undefined
          ),
        deliver: (event) => deps.delivery().deliver(event)
      })
    : null
  if (mentions) {
    // The operator approving a member's ungranted @ routes that reply again.
    registerMentionRouter(deps.repository, (event) => mentions.route(event))
  }
  if (deps.issueGrant && mentions) {
    registerRoomMentionApprovals({
      repository: deps.repository,
      issueGrant: deps.issueGrant,
      ...(deps.organization
        ? {
            isAgentCurrent: (agentId: string) =>
              !!deps
                .organization?.()
                .agents.some((agent) => agent.agentId === agentId && !agent.disabled)
          }
        : {}),
      route: (reply) => mentions.route(reply)
    })
  }
  if (deps.organization) {
    const approvals = studioApprovalsFor(deps.repository)
    if (!approvals.hasPolicy) {
      const organization = deps.organization
      studioApprovalsFor(deps.repository, {
        describeAgent: (id) =>
          organization().agents.find((agent) => agent.agentId === id)?.displayName ?? null,
        deliver: (event, id) => deps.delivery().deliver(event, undefined, id),
        policy: new StudioApprovalPolicyOwner({
          repository: deps.repository,
          organization,
          forwardToPrivate: async () => {
            throw new Error('studio_approval_private_delivery_unavailable')
          }
        })
      })
    }
  }
  const discussion = new RoomV2DiscussionRounds({
    repository: deps.repository,
    defaults: deps.defaults,
    reviewer:
      deps.reviewer ??
      ((id) => (deps.organization ? discussionReviewer(deps.organization(), id) : null)),
    ...(deps.organization ? { departments: departmentNames(deps.organization) } : {}),
    ...(deps.departments ? { departments: deps.departments } : {}),
    deliver: (event, targetAgentId) => deps.delivery().deliver(event, undefined, targetAgentId)
  })
  return {
    discussion,
    replyCommitted: (event) => {
      deps.acceptAnswer(event)
      mentions?.route(event)
      discussion.check(event)
    },
    onConversationIdle: () => mentions?.onConversationIdle(),
    ...(mentions ? { describePeers: (event, agentId) => mentions.turnContext(event, agentId) } : {})
  }
}
