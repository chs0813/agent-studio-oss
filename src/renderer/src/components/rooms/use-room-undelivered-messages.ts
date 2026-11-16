import { useEffect, useState } from 'react'
import type { RoomV2Snapshot, RoomV2UndeliveredMessage } from '../../../../shared/room-v2-api-types'

const NONE: ReadonlyMap<string, RoomV2UndeliveredMessage> = new Map()

/** Undelivered messages keyed by attention item, reloaded whenever the Room snapshot changes. */
export function useRoomUndeliveredMessages(
  snapshot: RoomV2Snapshot
): ReadonlyMap<string, RoomV2UndeliveredMessage> {
  const [loaded, setLoaded] = useState<{
    snapshot: RoomV2Snapshot
    messages: ReadonlyMap<string, RoomV2UndeliveredMessage>
  } | null>(null)
  const hasUndelivered = (snapshot.attentionItems ?? []).some(
    (item) => item.category === 'delivery_failed' && item.status === 'open'
  )
  useEffect(() => {
    const list = window.api?.roomV2?.listUndelivered
    if (!hasUndelivered || !list) {
      return
    }
    let cancelled = false
    void list({ roomId: snapshot.room.id }).then(
      (messages) => {
        if (!cancelled) {
          setLoaded({
            snapshot,
            messages: new Map(messages.map((message) => [message.attentionId, message]))
          })
        }
      },
      () => undefined
    )
    return () => {
      cancelled = true
    }
  }, [hasUndelivered, snapshot])
  return hasUndelivered && loaded?.snapshot === snapshot ? loaded.messages : NONE
}
