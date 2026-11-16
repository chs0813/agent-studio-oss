import { useSyncExternalStore } from 'react'
import type { StudioPendingActionTarget } from '../../../../shared/studio-pending-actions'
import type { RoomV2Event } from '../../../../shared/room-v2-types'

type RoomTarget =
  | { kind: 'room'; roomId: string }
  | Extract<StudioPendingActionTarget, { kind: 'room_attention' | 'decision_memo' | 'ticket' }>
type Focus = { target: RoomTarget; events: readonly RoomV2Event[] }
let current: Focus | null = null
const listeners = new Set<() => void>()

export function setPendingRoomFocus(focus: Focus | null): void {
  current = focus
  for (const listener of listeners) {
    listener()
  }
}
export function readPendingRoomFocus(): Focus | null {
  return current
}
export function subscribePendingRoomFocus(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export function usePendingRoomFocus(): Focus | null {
  return useSyncExternalStore(subscribePendingRoomFocus, readPendingRoomFocus, () => null)
}

/** Two bounded reads preserve the moderator's original request without loading intervening history. */
export async function readPendingMemoContext(
  target: Extract<RoomTarget, { kind: 'decision_memo' }>
): Promise<readonly RoomV2Event[]> {
  const pages = await Promise.all(
    [target.requestSequence, target.sequence].map((sequence) =>
      window.api.roomV2.listEvents({ roomId: target.roomId, afterSequence: sequence - 1, limit: 1 })
    )
  )
  const request = pages[0].events[0]
  const reply = pages[1].events[0]
  if (
    !request ||
    !reply ||
    request.roomId !== target.roomId ||
    reply.roomId !== target.roomId ||
    request.sequence !== target.requestSequence ||
    reply.sequence !== target.sequence ||
    reply.id !== target.eventId ||
    reply.causationId !== request.id
  ) {
    throw new Error('room_pending_memo_context_unavailable')
  }
  return [request, reply]
}

export function focusPendingElement(node: HTMLElement | null): void {
  if (!node) {
    return
  }
  let parent: HTMLElement | null = node.parentElement
  while (parent) {
    if (parent instanceof HTMLDetailsElement) {
      parent.open = true
    }
    parent = parent.parentElement
  }
  node.scrollIntoView({ block: 'nearest' })
  node.focus({ preventScroll: true })
}
