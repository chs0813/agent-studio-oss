import type { StudioDirectMessage } from '../../shared/studio-direct-message'

/** The renderer-visible part of a direct message; message text and approval state stay main-side. */
export function directMessageSummary(row: StudioDirectMessage) {
  return {
    dmId: row.dmId,
    fromAgentId: row.fromAgentId,
    toAgentId: row.toAgentId,
    fromName: row.fromName,
    toName: row.toName,
    status: row.status,
    fromBinding: row.fromBinding,
    toBinding: row.toBinding,
    replyItemId: row.replyItemId,
    errorCode: row.errorCode,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  }
}
