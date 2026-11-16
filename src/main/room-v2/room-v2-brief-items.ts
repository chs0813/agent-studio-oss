import { z } from 'zod'
import { DECISION_MEMO_APPROVED_PREFIX } from '../../shared/studio-decision-memo'
import { RoomV2EventSchema, type RoomV2Actor } from '../../shared/room-v2-types'
import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import type { RoomV2Database } from './room-v2-database'
import type { RoomV2BriefStore } from './room-v2-brief-store'
import { stable } from './room-v2-native-delivery-records'

export const BeginRoomBriefItemSchema = z
  .object({
    kind: z.enum(['day', 'chat']),
    title: z.string().trim().min(1).max(200),
    timeZone: z.string().min(1).max(100).optional(),
    idempotencyKey: z.string().min(1).max(200)
  })
  .strict()
const itemSchema = z.object({
  id: z.string(),
  roomId: z.string(),
  kind: z.enum(['day', 'chat']),
  title: z.string(),
  timeZone: z.string(),
  day: z.string(),
  startedAt: z.string(),
  closedAt: z.string().nullable()
})
export type RoomBriefReference = {
  title: string
  link: {
    tool: 'room_get_context'
    arguments: {
      reference: { kind: 'event' | 'item' | 'ticket'; id: string }
    }
  }
}

function dayAt(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(at)
}

/** Only Room context boundaries live here; work/runs and discussion decisions remain with their owners. */
export class RoomV2BriefItems {
  constructor(
    private readonly db: RoomV2Database,
    private readonly briefs: RoomV2BriefStore
  ) {}

  begin(roomId: string, actor: RoomV2Actor, input: unknown, now = new Date()) {
    this.briefs.authorize(roomId, actor, true)
    const request = BeginRoomBriefItemSchema.parse(input)
    const timeZone = request.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
    const day = dayAt(now, timeZone)
    const id = stable(
      'room-context-item',
      `${roomId}:${request.kind}:${request.kind === 'day' ? day : request.idempotencyKey}`
    )
    const existing = this.get(roomId, actor, id)
    if (existing) {
      return existing
    }
    const item = itemSchema.parse({
      id,
      roomId,
      kind: request.kind,
      title: request.title,
      timeZone,
      day,
      startedAt: now.toISOString(),
      closedAt: null
    })
    this.db
      .prepare(`INSERT INTO room_brief_items(item_id, room_id, item_json) VALUES (?, ?, ?)`)
      .run(id, roomId, JSON.stringify(item))
    return item
  }

  get(roomId: string, actor: RoomV2Actor, id: string) {
    this.briefs.authorize(roomId, actor)
    const row = this.db
      .prepare('SELECT item_json FROM room_brief_items WHERE room_id = ? AND item_id = ?')
      .get(roomId, id)
    return row ? itemSchema.parse(JSON.parse(String(row.item_json))) : null
  }

  pending(roomId: string): RoomBriefReference[] {
    return this.db
      .prepare(`SELECT item_json FROM room_brief_items WHERE room_id = ? AND json_extract(item_json, '$.closedAt') IS NULL
      ORDER BY rowid DESC LIMIT 3`)
      .all(roomId)
      .map((row): RoomBriefReference => {
        const item = itemSchema.parse(JSON.parse(String(row.item_json)))
        return {
          title: item.title,
          link: {
            tool: 'room_get_context',
            arguments: { reference: { kind: 'item', id: item.id } }
          }
        }
      })
  }

  completed(
    now: Date,
    workflows: readonly WorkflowRunRecord[] = [],
    workflowRooms: readonly { roomId: string; workflowRunId: string }[] = []
  ) {
    const result: { roomId: string; key: string; completedAt: string }[] = []
    for (const row of this.db.prepare('SELECT item_json FROM room_brief_items').all()) {
      const item = itemSchema.parse(JSON.parse(String(row.item_json)))
      if (!item.closedAt) {
        const running = this.db
          .prepare(
            `SELECT 1 FROM room_deliveries WHERE room_id = ? AND status IN ('working','wake_requested','unknown') LIMIT 1`
          )
          .get(item.roomId)
        if (running) {
          continue
        }
        const message = this.db
          .prepare(`SELECT created_at FROM room_events WHERE room_id = ? AND event_type = 'message'
          AND json_type(event_json, '$.sourceRef') IS NULL ORDER BY sequence DESC LIMIT 1`)
          .get(item.roomId)
        const lastActivity = Math.max(
          Date.parse(item.startedAt),
          message ? Date.parse(String(message.created_at)) : 0
        )
        const ended =
          item.kind === 'day'
            ? dayAt(now, item.timeZone) !== item.day
            : now.getTime() - lastActivity >= 4 * 60 * 60_000
        if (!ended) {
          continue
        }
        item.closedAt = now.toISOString()
        this.db
          .prepare('UPDATE room_brief_items SET item_json = ? WHERE item_id = ?')
          .run(JSON.stringify(item), item.id)
      }
      result.push({ roomId: item.roomId, key: `context:${item.id}`, completedAt: item.closedAt })
    }
    const rows = this.db
      .prepare(`SELECT event_json FROM room_events WHERE event_type = 'system'
      AND substr(json_extract(event_json, '$.body'), 1, ?) = ? ORDER BY created_at DESC LIMIT 500`)
      .all(DECISION_MEMO_APPROVED_PREFIX.length, DECISION_MEMO_APPROVED_PREFIX)
    for (const row of rows) {
      const event = RoomV2EventSchema.parse(JSON.parse(String(row.event_json)))
      const replyId = event.body?.slice(DECISION_MEMO_APPROVED_PREFIX.length)
      if (
        replyId &&
        event.id === stable('room-memo-approved', replyId) &&
        event.causationId === replyId
      ) {
        result.push({
          roomId: event.roomId,
          key: `discussion:${replyId}`,
          completedAt: event.createdAt
        })
      }
    }
    for (const run of workflows) {
      if (!['completed', 'failed', 'cancelled'].includes(run.status)) {
        continue
      }
      const links = this.db
        .prepare(`SELECT DISTINCT room_id FROM room_events WHERE json_extract(event_json, '$.sourceRef.kind') = 'workflow'
        AND json_extract(event_json, '$.sourceRef.id') = ?`)
        .all(run.workflowRunId)
      const roomIds = new Set([
        ...links.map((link) => String(link.room_id)),
        ...workflowRooms
          .filter((contract) => contract.workflowRunId === run.workflowRunId)
          .map((contract) => contract.roomId)
      ])
      for (const roomId of roomIds) {
        result.push({
          roomId,
          key: `workflow:${run.workflowRunId}`,
          completedAt: run.updatedAt
        })
      }
    }
    return result
  }
}
