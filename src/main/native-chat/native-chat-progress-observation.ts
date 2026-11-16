import { createHash } from 'node:crypto'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'

/** Only exact-turn output or an actual lifecycle transition is progress. */
export function nativeChatProgressPatch(
  item: NativeChatQueueItem,
  event: NativeSessionEvent,
  receivedAt: string
): Pick<NativeChatQueueItem, 'lastProgressAt' | 'lastProgressKey' | 'lastProgressSourceAt'> | null {
  if (!item.turnId || event.correlation === 'session') {
    return null
  }
  const message = [...(event.messages ?? []), ...(event.message ? [event.message] : [])].findLast(
    (entry) => entry.turnId === item.turnId && entry.role !== 'user'
  )
  const lifecycle =
    event.lifecycle?.turnId === item.turnId && event.lifecycle.state !== item.status
      ? event.lifecycle
      : undefined
  if (!message && !lifecycle) {
    return null
  }
  const sourceAt = message?.timestamp ?? lifecycle?.timestamp ?? undefined
  if (
    sourceAt !== undefined &&
    item.lastProgressSourceAt !== undefined &&
    sourceAt < item.lastProgressSourceAt
  ) {
    return null
  }
  const key = createHash('sha256')
    .update(
      JSON.stringify(
        message
          ? [message.id, message.turnId, message.blocks]
          : [lifecycle?.turnId, lifecycle?.state]
      )
    )
    .digest('hex')
  if (item.lastProgressKey === key) {
    return null
  }
  return {
    lastProgressAt: receivedAt,
    lastProgressKey: key,
    ...(sourceAt === undefined ? {} : { lastProgressSourceAt: sourceAt })
  }
}
