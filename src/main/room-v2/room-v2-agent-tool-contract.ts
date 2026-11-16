import { BeginRoomBriefItemSchema } from './room-v2-brief-items'
import { STUDIO_TOOL_NAMES } from '../../shared/studio-role-permissions'
import { z } from 'zod'

// Members ask each other by writing `@name` in a reply (room-v2-mention-routing.ts), the same
// for every agent system; Room exposes no messaging tool. This one only reads grants for the
// workflow and organization tools.
export const roomToolInputs = {
  [STUDIO_TOOL_NAMES.getRoomContext]: z
    .object({
      reference: z
        .object({ kind: z.enum(['item', 'ticket', 'event']), id: z.string().min(1).max(200) })
        .strict()
        .optional()
    })
    .strict(),
  [STUDIO_TOOL_NAMES.beginRoomItem]: BeginRoomBriefItemSchema,
  [STUDIO_TOOL_NAMES.updateRoomBrief]: z
    .object({ summary: z.string().min(1).max(2000), parentId: z.string().min(1).nullable() })
    .strict()
}
const descriptions = {
  [STUDIO_TOOL_NAMES.beginRoomItem]:
    'As the current Room owner, moderator or department lead, explicitly begin a day brief or manual chat item. Day items end in their named timezone; idle chat items end after four hours.',
  [STUDIO_TOOL_NAMES.updateRoomBrief]:
    'Revise only this Room brief as its current responsible owner. Use the parent version from room_get_context; stale edits are rejected.',
  [STUDIO_TOOL_NAMES.getRoomContext]:
    'Read this active Room turn, member ids and existing authorized grant ids for workflow and organization tools. To ask another member, write @name in your reply instead.'
}
export const roomToolDefinitions = Object.entries(roomToolInputs).map(([name, schema]) => ({
  name,
  description: descriptions[name as keyof typeof descriptions],
  inputSchema: z.toJSONSchema(schema)
}))
