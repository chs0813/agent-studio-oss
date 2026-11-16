import { RoomV2EventSchema, type RoomV2Event } from '../../shared/room-v2-types'
import {
  DECISION_MEMO_APPROVED_PREFIX,
  DECISION_MEMO_DECLINED_PREFIX
} from '../../shared/studio-decision-memo'
import type { RoomV2Database } from './room-v2-database'
import { readJsonList } from './room-v2-record-utils'

/** Only unapproved discussion-summary replies and their requests cross into the projection. */
export function pendingDecisionMemoEvents(db: RoomV2Database): RoomV2Event[] {
  return readJsonList(
    db,
    `
    WITH pending AS (
      SELECT reply.event_json AS reply_json, request.event_json AS request_json
      FROM room_events reply
      JOIN room_events request ON request.event_id = json_extract(reply.event_json, '$.causationId')
        AND request.room_id = reply.room_id
      WHERE reply.event_type = 'message'
        AND json_extract(request.event_json, '$.sourceRef.kind') = 'discussion_summary'
        AND NOT EXISTS (
          SELECT 1 FROM room_events later
          WHERE later.room_id = request.room_id AND later.sequence > request.sequence
            AND json_extract(request.event_json, '$.discussionDecision.startId') IS NOT NULL
            AND (
              (json_extract(later.event_json, '$.sourceRef.id') = json_extract(request.event_json, '$.discussionDecision.startId')
               AND json_extract(later.event_json, '$.sourceRef.kind') IN ('discussion_round', 'discussion_summary'))
              OR (json_extract(request.event_json, '$.discussionDecision.extensionApprovalId') IS NULL
               AND json_extract(later.event_json, '$.discussionExtension.startId') = json_extract(request.event_json, '$.discussionDecision.startId')
               AND json_extract(later.event_json, '$.discussionExtension.baseRound') = json_extract(request.event_json, '$.discussionDecision.round'))
            )
        )
        AND NOT EXISTS (
          SELECT 1 FROM room_events decision
          WHERE decision.room_id = reply.room_id AND decision.event_type = 'system'
            AND json_extract(decision.event_json, '$.body') IN (? || reply.event_id, ? || reply.event_id)
        )
    )
    SELECT request_json AS value_json FROM pending
    UNION SELECT reply_json AS value_json FROM pending
  `,
    [DECISION_MEMO_APPROVED_PREFIX, DECISION_MEMO_DECLINED_PREFIX],
    RoomV2EventSchema
  )
}
