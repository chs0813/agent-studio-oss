import { resolveRoomMentions } from '../../shared/room-v2-mention-text'
import type { RoomV2Event } from '../../shared/room-v2-types'
import {
  StudioRoomMentionActionSchema,
  type StudioRoomMentionAction
} from '../../shared/studio-room-mention-action'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'

export function roomMentionApprovalSource(
  reply: RoomV2Event,
  input: StudioRoomMentionAction,
  repository: Pick<RoomV2Repository, 'getEventById' | 'listMembers'>,
  describeAgent: (id: string) => string | null
) {
  const action = StudioRoomMentionActionSchema.parse(input)
  const stored = repository.getEventById(reply.roomId, reply.id)
  if (
    reply.actor.kind !== 'agent' ||
    action.replyId !== reply.id ||
    JSON.stringify(stored) !== JSON.stringify(reply)
  ) {
    throw new Error('room_mention_approval_source_invalid')
  }
  const candidates = repository
    .listMembers(reply.roomId)
    .filter((member) => member.status === 'active' && member.agentId !== reply.actor.id)
    .map((member) => ({
      agentId: member.agentId,
      name: describeAgent(member.agentId) ?? member.agentId
    }))
  const communicationParticipants =
    action.kind === 'mention_all' ||
    resolveRoomMentions(reply.body ?? '', [{ agentId: 'room:mention-all', name: '所有人' }])
      .length > 0
      ? candidates.map((member) => member.agentId)
      : resolveRoomMentions(reply.body ?? '', candidates)
  return [
    reply.actor.id,
    reply.roomId,
    {
      category: 'irreversible',
      title: action.kind === 'grant' ? '授权原消息发起 Room 协作' : '允许原消息 @所有人',
      detail: `${action.kind === 'grant' ? '在当前群聊授予该成员最多 10 次协作往返，并路由原消息的 @请求。' : '只允许原消息的 @所有人，不扩大成员已有协作授权。'}\n原消息：${reply.id}\n原文摘要：${(reply.body ?? '').slice(0, 240)}`
    },
    `room-mention:${action.kind}:${reply.id}`,
    { roomMention: action, communicationParticipants }
  ] as const
}
