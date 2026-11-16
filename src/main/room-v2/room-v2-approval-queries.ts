import { z } from 'zod'
import type { RoomV2Database } from './room-v2-database'
import {
  RoomV2EventSchema,
  RoomV2AttentionItemSchema,
  type RoomV2Event
} from '../../shared/room-v2-types'
import type { StudioApprovalKind } from '../../shared/studio-approval-policy'
import { readJsonList } from './room-v2-record-utils'
import { StudioApprovalDigestGroupSchema } from '../../shared/studio-approval-digest'

export function readUnresolvedPermissionExecution(
  db: RoomV2Database,
  roomId: string,
  correlationId: string
) {
  return (
    readJsonList(
      db,
      `SELECT event_json AS value_json FROM room_events
    WHERE room_id = ? AND json_extract(event_json, '$.correlationId') = ?
      AND json_extract(event_json, '$.permissionExecution.phase') IN ('claimed', 'unverifiable')
      AND NOT EXISTS (SELECT 1 FROM room_events AS result
        WHERE result.room_id = room_events.room_id
          AND json_extract(result.event_json, '$.correlationId') = json_extract(room_events.event_json, '$.correlationId')
          AND json_extract(result.event_json, '$.permissionExecution.actionId') = json_extract(room_events.event_json, '$.permissionExecution.actionId')
          AND json_extract(result.event_json, '$.permissionExecution.phase') = 'returned')
    ORDER BY sequence DESC LIMIT 1`,
      [roomId, correlationId],
      RoomV2EventSchema
    )[0] ?? null
  )
}

export function readRoomApprovalRecovery(
  db: RoomV2Database,
  roomId: string,
  kind:
    | 'mention'
    | 'memo'
    | 'ticket'
    | 'recovery'
    | 'attention_recovery'
    | 'closed_recovery'
    | 'plan' = 'mention'
) {
  if (kind === 'closed_recovery') {
    return readClosedRoomRecoveryAttention(db, roomId)
  }
  return readJsonList(
    db,
    `SELECT a.attention_json AS value_json FROM room_attention_items AS a
    JOIN room_events AS request ON request.event_id = json_extract(a.attention_json, '$.source.id') AND request.room_id = a.room_id
    LEFT JOIN room_events AS result ON result.event_id = request.event_id || ? AND result.room_id = a.room_id
    WHERE a.room_id = ? ${kind === 'plan' ? '' : "AND a.status = 'resolved'"}

      AND json_extract(a.attention_json, '$.category') = 'approval_required'
      AND json_extract(request.event_json, ?) IS NOT NULL
      AND result.event_id IS NULL
      AND json_extract(a.attention_json, '$.recoveryResolution.decision') IS NULL
      ${kind === 'plan' ? `AND EXISTS (SELECT 1 FROM room_events AS decision WHERE decision.room_id = a.room_id AND json_extract(decision.event_json, '$.causationId') = request.event_id AND json_extract(decision.event_json, '$.approvalRecord.requestId') = request.event_id AND json_extract(decision.event_json, '$.sourceRef.id') = 'approve:' || a.attention_id AND json_extract(decision.event_json, '$.actor.kind') = 'operator' AND json_extract(decision.event_json, '$.approvalRecord.decision') = 'approve')` : ''}
    ORDER BY a.updated_at, a.attention_id LIMIT 100`,
    [
      kind === 'plan'
        ? ':plan-summary'
        : kind === 'mention'
          ? ':mention-result'
          : kind === 'memo'
            ? ':memo-result'
            : kind === 'recovery'
              ? ':recovery-result'
              : kind === 'attention_recovery'
                ? ':attention-result'
                : ':ticket-result',
      roomId,
      kind === 'plan'
        ? '$.approvalPlan'
        : kind === 'mention'
          ? '$.roomMentionAction'
          : kind === 'memo'
            ? '$.decisionMemoAction'
            : kind === 'recovery'
              ? '$.recoveryReference'
              : kind === 'attention_recovery'
                ? '$.attentionReview'
                : '$.ticketApprovalAction'
    ],
    RoomV2AttentionItemSchema
  )
}

/** Join by the existing correlation index; the original recovery attention is never repointed. */
export function readRoomExecutionReviewRecovery(db: RoomV2Database, roomId: string) {
  return readJsonList(
    db,
    `SELECT a.attention_json AS value_json FROM room_attention_items AS a
    JOIN room_events AS request ON request.room_id = a.room_id
      AND json_extract(request.event_json, '$.correlationId') = a.attention_id
    JOIN room_events AS decision ON decision.room_id = a.room_id
      AND json_extract(decision.event_json, '$.correlationId') = a.attention_id
      AND json_extract(decision.event_json, '$.approvalRecord.requestId') = request.event_id
    LEFT JOIN room_events AS result ON result.room_id = a.room_id
      AND result.event_id = request.event_id || ':execution-review-result'
    WHERE a.room_id = ? AND json_extract(a.attention_json, '$.category') = 'human_required'
      AND json_extract(request.event_json, '$.executionReviewAction.attentionId') = a.attention_id
      AND json_extract(decision.event_json, '$.approvalRecord.decision') IN ('approve', 'decline')
      AND result.event_id IS NULL
    ORDER BY a.updated_at, a.attention_id LIMIT 100`,
    [roomId],
    RoomV2AttentionItemSchema
  )
}

export function readApprovalDigestGroups(db: RoomV2Database, startAt: string, endAt: string) {
  const rows = db
    .prepare(`SELECT
    COALESCE(json_extract(event_json, '$.approvalRecord.kind'), 'legacy') AS kind,
    COALESCE(json_extract(event_json, '$.approvalRecord.decidedBy'),
      CASE json_extract(event_json, '$.actor.kind') WHEN 'operator' THEN 'operator'
        WHEN 'agent' THEN 'agent:' || json_extract(event_json, '$.actor.id') ELSE 'system' END) AS decidedBy,
    COALESCE(json_extract(event_json, '$.approvalRecord.decision'),
      CASE WHEN json_extract(event_json, '$.sourceRef.id') GLOB 'approve:studio-approval-*'
        THEN 'approve' ELSE 'decline' END) AS decision,
    COUNT(*) AS count,
    json_extract(event_json, '$.approvalRecord.amount.currency') AS currency,
    SUM(json_extract(event_json, '$.approvalRecord.amount.minor')) AS amountMinor
    FROM room_events WHERE created_at >= ? AND created_at < ? AND (
      json_extract(event_json, '$.approvalRecord.decision') IN ('approve', 'decline', 'escalate')
      OR (json_extract(event_json, '$.sourceRef.kind') = 'approval' AND (
        json_extract(event_json, '$.sourceRef.id') GLOB 'approve:studio-approval-*'
        OR json_extract(event_json, '$.sourceRef.id') GLOB 'decline:studio-approval-*')))
    GROUP BY kind, decidedBy, decision, currency ORDER BY kind, decidedBy, decision, currency LIMIT 501`)
    .all(startAt, endAt)
  return {
    groups: rows.slice(0, 500).map((row) => StudioApprovalDigestGroupSchema.parse(row)),
    truncated: rows.length > 500
  }
}

export function readSuperiorApprovalUsage(
  db: RoomV2Database,
  approverId: string,
  at: string
): number {
  const now = Date.parse(at)
  if (!Number.isFinite(now)) {
    throw new Error('studio_approval_invalid_time')
  }
  const row = db
    .prepare(`SELECT COUNT(*) AS count FROM room_events
    WHERE json_extract(event_json, '$.approvalRecord.route.mode') = 'superior'
      AND (json_extract(event_json, '$.approvalRecord.decision') IS NULL
        OR json_extract(event_json, '$.approvalRecord.decision') = 'escalate')
      AND json_extract(event_json, '$.approvalRecord.route.approverId') = ?
      AND created_at > ? AND created_at <= ?`)
    .get(approverId, new Date(now - 3600000).toISOString(), at)
  return z.object({ count: z.number().int().nonnegative() }).parse(row).count
}

export function readAutomaticApprovalUsage(
  db: RoomV2Database,
  kind: StudioApprovalKind,
  requesterId: string,
  at: string
) {
  const now = Date.parse(at)
  if (!Number.isFinite(now)) {
    throw new Error('studio_approval_invalid_time')
  }
  const row = db
    .prepare(`SELECT
    COALESCE(SUM(CASE WHEN created_at > ? THEN 1 ELSE 0 END), 0) AS hour,
    COUNT(*) AS day FROM room_events
    WHERE json_extract(event_json, '$.approvalRecord.decidedBy') = 'auto'
      AND json_extract(event_json, '$.approvalRecord.decision') = 'approve'
      AND created_at > ? AND created_at <= ?
      AND json_extract(event_json, '$.approvalRecord.kind') = ?
      AND json_extract(event_json, '$.approvalRecord.requesterId') = ?`)
    .get(
      new Date(now - 3600000).toISOString(),
      new Date(now - 86400000).toISOString(),
      at,
      kind,
      requesterId
    )
  return z
    .object({ hour: z.number().int().nonnegative(), day: z.number().int().nonnegative() })
    .parse(row)
}

export function readLatestApprovalRoute(
  db: RoomV2Database,
  request: RoomV2Event
): RoomV2Event | null {
  return (
    readJsonList(
      db,
      `SELECT event_json AS value_json FROM room_events
    WHERE room_id = ? AND json_extract(event_json, '$.correlationId') = ?
      AND event_type = 'approval' AND json_extract(event_json, '$.approvalRecord.requestId') = ?
    ORDER BY sequence DESC LIMIT 1`,
      [request.roomId, request.correlationId, request.id],
      RoomV2EventSchema
    )[0] ?? null
  )
}

/** Only the binding's unresolved closing transaction can leave a closed recovery fence behind. */
export function readClosedRoomRecoveryAttention(db: RoomV2Database, roomId: string) {
  return readJsonList(
    db,
    `SELECT a.attention_json AS value_json
 FROM room_conversation_bindings AS b
 JOIN room_deliveries AS d ON d.room_id = b.room_id AND d.agent_id = b.agent_id AND d.status = 'failed' AND d.updated_at = b.updated_at
 JOIN room_attention_items AS a ON a.room_id = d.room_id AND a.status = 'resolved' AND a.updated_at = d.updated_at AND json_extract(a.attention_json, '$.source.id') = d.delivery_id
 WHERE b.room_id = ? AND b.status = 'stale'
 AND json_extract(a.attention_json, '$.category') = 'human_required'
 AND json_extract(d.delivery_json, '$.reason') = 'unverifiable'
 AND COALESCE(json_extract(d.delivery_json, '$.recoveryResolution.released'), 0) = 0
 AND json_extract(d.delivery_json, '$.nativeSessionRef') = json_extract(b.binding_json, '$.sessionRef')`,
    [roomId],
    RoomV2AttentionItemSchema
  )
}
