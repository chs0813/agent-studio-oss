import type { RoomV2AttentionItem } from '../../shared/room-v2-types'

/**
 * Merge a room's own attention rows with what a native workflow run projects into it.
 *
 * Why the projection is merged on read rather than written: an attention row is a *signal*, and a
 * native run's gate already has one owner — the execution authority. Copying the gate into a
 * second table would create a second terminal (a resolved row for a run that is still parked), so
 * the projection is recomputed from the authority on every read and never persisted.
 *
 * Why a durable row wins on id collision: a row the room already recorded — including one it
 * resolved — is a decision someone took here, and resurrecting it from a recomputed projection
 * would undo that. Today no durable row carries a `workflow` source, so this only guards the day
 * one appears.
 */
export function mergeRoomAttentionItems(
  durable: readonly RoomV2AttentionItem[],
  projected: readonly RoomV2AttentionItem[]
): readonly RoomV2AttentionItem[] {
  if (projected.length === 0) {
    return durable
  }
  const byId = new Map(durable.map((item) => [item.id, item]))
  for (const item of projected) {
    if (!byId.has(item.id)) {
      byId.set(item.id, item)
    }
  }
  return [...byId.values()]
}
