import { useEffect, useState } from 'react'
import type { RoomV2MessageReceipt } from '../../../../shared/room-v2-api-types'
import type { RoomV2Event } from '../../../../shared/room-v2-types'

const NONE: Readonly<Record<string, RoomV2MessageReceipt[]>> = {}
/** Bounds each request without dropping older visible messages. */
const MAX_RECEIPT_MESSAGES = 50

/**
 * Actual per-recipient receipts for all visible messages, refreshed as events arrive.
 * A member reply's @ requests are hidden in the
 * timeline (they repeat it), so their receipts, (pass) proof included, are shown under it.
 */
export function useRoomMessageReceipts(
  events: readonly RoomV2Event[]
): Readonly<Record<string, RoomV2MessageReceipt[]>> {
  const [loaded, setLoaded] = useState<{
    roomId: string
    receipts: Readonly<Record<string, RoomV2MessageReceipt[]>>
  } | null>(null)
  const messages = events.filter((event) => event.type === 'message')
  // Each request id with the reply it came from, as `request>reply` pairs.
  const askedByKey = messages
    .flatMap((event) =>
      event.agentExchange?.phase === 'request' && event.causationId
        ? [`${event.id}>${event.causationId}`]
        : []
    )
    .join(',')
  const roomId = messages[0]?.roomId ?? null
  // Why the latest event id is a dependency: any new event (a reply, a status change) may
  // have advanced a delivery, so the receipts are re-read rather than pushed.
  const eventIds = messages.map((event) => event.id).join(',')
  const latestEventId = events.at(-1)?.id ?? ''
  useEffect(() => {
    const list = window.api?.roomV2?.listMessageReceipts
    if (!roomId || !list) {
      return
    }
    let cancelled = false
    const ids = eventIds.split(',')
    const requests: Promise<Record<string, RoomV2MessageReceipt[]>>[] = []
    for (let start = 0; start < ids.length; start += MAX_RECEIPT_MESSAGES) {
      requests.push(list({ roomId, eventIds: ids.slice(start, start + MAX_RECEIPT_MESSAGES) }))
    }
    void Promise.all(requests).then(
      (batches) => {
        const receipts = Object.fromEntries(batches.flatMap((batch) => Object.entries(batch)))
        if (!cancelled) {
          const askedBy = new Map(
            askedByKey
              .split(',')
              .filter(Boolean)
              .map((pair) => {
                const [request = '', reply = ''] = pair.split('>')
                return [request, reply] as const
              })
          )
          setLoaded({ roomId, receipts: underAskingReply(receipts, askedBy) })
        }
      },
      () => undefined
    )
    return () => {
      cancelled = true
    }
  }, [askedByKey, eventIds, latestEventId, roomId])
  // Keep showing the previous receipts while a refresh is in flight, so lines do not flicker.
  return loaded?.roomId === roomId ? loaded.receipts : NONE
}

/** Moves each @ request's receipts under the reply that asked, merged per reply. */
export function underAskingReply(
  receipts: Readonly<Record<string, RoomV2MessageReceipt[]>>,
  askedBy: ReadonlyMap<string, string>
): Record<string, RoomV2MessageReceipt[]> {
  const merged: Record<string, RoomV2MessageReceipt[]> = {}
  for (const [eventId, list] of Object.entries(receipts)) {
    const key = askedBy.get(eventId) ?? eventId
    merged[key] = [...(merged[key] ?? []), ...list]
  }
  return merged
}
