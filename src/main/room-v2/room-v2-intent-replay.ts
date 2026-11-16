import { createHash } from 'node:crypto'

import type { RoomV2Repository } from './room-v2-repository'

/**
 * Idempotency for a Room mutation: one intent fingerprint, and the two guards that decide whether
 * a repeat of that intent is the same event or a conflicting one.
 *
 * Why this is its own module rather than more of the product service: it is not product semantics
 * — it never decides what a room *means*, only whether a repeated request is the same request. The
 * service had grown past its line budget and this was the one block with no Room-specific logic in
 * it.
 */

/** A stable fingerprint of what a mutation was trying to do, so a replay can be recognised. */
export function fingerprintIntent(operation: string, payload: unknown): string {
  return `sha256:${createHash('sha256').update(JSON.stringify({ operation, payload })).digest('hex')}`
}

/**
 * The event this idempotency key already produced, or `null` if the key is new.
 *
 * Why a mismatch throws rather than returning: the same key describing a *different* intent is a
 * client bug, and answering it with the earlier event would silently apply the wrong request.
 */
export function findMatchingReplay(
  repository: RoomV2Repository,
  roomId: string,
  idempotencyKey: string,
  intentHash: string
) {
  const event = repository.getEventByIdempotencyKey(roomId, idempotencyKey)
  if (!event) {
    return null
  }
  if (event.intentHash !== intentHash) {
    throw new Error('room_event_idempotency_conflict')
  }
  return event
}

/** Fails closed when a caller claims a replay that this key never produced. */
export function requireMatchingReplay(
  repository: RoomV2Repository,
  roomId: string,
  idempotencyKey: string,
  intentHash: string
): void {
  if (!findMatchingReplay(repository, roomId, idempotencyKey, intentHash)) {
    throw new Error('room_event_idempotency_missing')
  }
}
