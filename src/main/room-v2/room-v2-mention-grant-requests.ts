import { z } from 'zod'
import type { RoomV2AttentionItem, RoomV2Event } from '../../shared/room-v2-types'
import type { StudioRoomMentionAction } from '../../shared/studio-room-mention-action'
import { stable } from './room-v2-native-delivery-records'
import { studioApprovalsFor } from '../studio-messaging/studio-approval-runtime'
import {
  registerRoomMentionApprovals,
  roomMentionApprovalId,
  roomMentionPermissionApproved
} from './room-v2-mention-approval'
import type { RoomV2Repository } from './room-v2-repository'

export const RoomV2MentionGrantDecisionSchema = z
  .object({
    roomId: z.string().trim().min(1).max(240),
    attentionId: z.string().trim().min(1).max(240),
    decision: z.enum(['approve', 'dismiss'])
  })
  .strict()

const mentionRouters = new WeakMap<object, (reply: RoomV2Event) => void>()
export function registerMentionRouter(
  repository: object,
  route: (reply: RoomV2Event) => void
): void {
  mentionRouters.set(repository, route)
}
export function mentionRouterFor(repository: object): ((reply: RoomV2Event) => void) | null {
  return mentionRouters.get(repository) ?? null
}
export const mentionGrantAttentionId = (replyId: string) => roomMentionApprovalId('grant', replyId)
export const mentionPermissionAttentionId = (replyId: string) =>
  roomMentionApprovalId('mention_all', replyId)
const legacyGrantId = (replyId: string) => stable('room-mention-grant', replyId)
const legacyPermissionId = (replyId: string) => stable('room-mention-permission', replyId)

export function isPermissionMentionApproved(
  repository: RoomV2Repository,
  reply: RoomV2Event
): boolean {
  // Historical operator decisions remain readable; new decisions belong exclusively to WP16.
  const historical = repository.getEventById(
    reply.roomId,
    stable('room-mention-permission-decision', reply.id)
  )
  return (
    (historical?.actor.kind === 'operator' &&
      historical.causationId === reply.id &&
      historical.permissionMentionDecision?.replyId === reply.id &&
      historical.permissionMentionDecision.decision === 'approve') ||
    roomMentionPermissionApproved(repository, reply)
  )
}
export function openMentionPermissionRequest(
  repository: RoomV2Repository,
  reply: RoomV2Event,
  now: string,
  reviewOnly = false
): void {
  if (reviewOnly) {
    const id = legacyPermissionId(reply.id)
    if (!repository.listAttentionItems(reply.roomId).some((item) => item.id === id)) {
      repository.putAttentionItem({
        schemaVersion: 2,
        id,
        roomId: reply.roomId,
        source: { kind: 'event', id: reply.id },
        category: 'human_required',
        status: 'open',
        createdAt: now,
        updatedAt: now
      })
    }
    return
  }
  requestMention(repository, reply, 'mention_all', now)
}
export function openMentionGrantRequest(
  repository: RoomV2Repository,
  reply: RoomV2Event,
  now: string
): void {
  requestMention(repository, reply, 'grant', now)
}
function requestMention(
  repository: RoomV2Repository,
  reply: RoomV2Event,
  kind: StudioRoomMentionAction['kind'],
  now: string
) {
  const legacyId = kind === 'grant' ? legacyGrantId(reply.id) : legacyPermissionId(reply.id)
  const legacy = repository.listAttentionItems(reply.roomId).find((item) => item.id === legacyId)
  const entry = studioApprovalsFor(repository).requestRoomMention(reply, {
    schemaVersion: 1,
    kind,
    replyId: reply.id,
    membershipEpoch:
      repository.listMembers(reply.roomId).find((member) => member.agentId === reply.actor.id)
        ?.membershipEpoch ?? 0,
    ...(legacy ? { legacyAttentionId: legacy.id } : {})
  })
  if (legacy?.status === 'open') {
    repository.putAttentionItem({ ...legacy, status: 'resolved', updatedAt: now })
  }
  return entry
}
/** Legacy cards are retained for reading and delegated through WP16 when the operator answers. */
export function isMentionGrantRequest(item: RoomV2AttentionItem): boolean {
  return (
    item.category === 'approval_required' &&
    item.source.kind === 'event' &&
    [legacyGrantId(item.source.id), legacyPermissionId(item.source.id)].includes(item.id)
  )
}
export function decideMentionGrantRequest(
  deps: {
    repository: RoomV2Repository
    issueGrant: (input: unknown) => unknown
    route: (reply: RoomV2Event) => void
    now: () => Date
  },
  input: unknown
): 'applied' | 'already_handled' {
  const { roomId, attentionId, decision } = RoomV2MentionGrantDecisionSchema.parse(input)
  const item = deps.repository.listAttentionItems(roomId).find((entry) => entry.id === attentionId)
  if (!item) {
    throw new Error('room_mention_grant_request_not_found')
  }
  const source = deps.repository.getEventById(roomId, item.source.id)
  const queue = registerRoomMentionApprovals(deps)
  if (source?.roomMentionAction) {
    return queue.decide({
      roomId,
      attentionId,
      decision: decision === 'approve' ? 'approve' : 'decline'
    })
  }
  if (!isMentionGrantRequest(item)) {
    throw new Error('room_mention_grant_request_not_found')
  }
  if (item.status === 'resolved') {
    return 'already_handled'
  }
  if (!source || source.actor.kind !== 'agent') {
    throw new Error('room_mention_grant_reply_missing')
  }
  const kind = item.id === legacyPermissionId(source.id) ? 'mention_all' : 'grant'
  const entry = requestMention(deps.repository, source, kind, deps.now().toISOString())
  return queue.decide({
    roomId,
    attentionId: entry.attentionId,
    decision: decision === 'approve' ? 'approve' : 'decline'
  })
}
