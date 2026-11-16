/** A presentation category; the original delivery reason remains separate evidence. */
export type RoomV2ActivityReason =
  | 'quota_exhausted'
  | 'delivery_held'
  | 'outcome_unknown'
  | 'persist_failed'
  | 'folder_busy'
  | 'grant_required'
  | 'approval_pending'
  | 'permission_reconnect'
  | 'delivery_failed'
