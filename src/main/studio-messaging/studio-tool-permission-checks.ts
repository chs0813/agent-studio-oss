import {
  StudioPermissionIdSchema,
  STUDIO_TOOL_NAMES,
  type StudioPermissionId
} from '../../shared/studio-role-permissions'
import { StudioSendMessageSchema } from '../../shared/studio-agent-messaging'
import { resolveRoomMentions } from '../../shared/room-v2-mention-text'

export const studioTextMentionsEveryone = (text: string): boolean =>
  resolveRoomMentions(text, [{ agentId: 'room:mention-all', name: '所有人' }]).length > 0

export function studioToolPermissionChecks(tool: string, args: unknown): StudioPermissionId[] {
  const id = StudioPermissionIdSchema.parse(tool)
  if (id === STUDIO_TOOL_NAMES.createRoom) {
    return [id, 'room.invite']
  }
  const message =
    id === STUDIO_TOOL_NAMES.sendMessage ? StudioSendMessageSchema.safeParse(args) : null
  return message?.success && studioTextMentionsEveryone(message.data.text)
    ? [id, 'room.mention_all']
    : [id]
}
