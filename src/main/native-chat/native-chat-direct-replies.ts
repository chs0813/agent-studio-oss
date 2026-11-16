import type { StudioDirectMessageStore } from '../collaboration-kernel/studio-direct-message-store'
import {
  nativeChatQueueScopeKey,
  type NativeChatQueueScope,
  type NativeChatQueueSnapshot
} from '../../shared/native-chat-message-queue'

type Source = Pick<StudioDirectMessageStore, 'get' | 'subscribe'>
/** Projects the private-message owner into its original recipient's queue view. */
export class NativeChatDirectReplies {
  private source: Source | undefined
  private unsubscribe: (() => void) | undefined
  constructor(private readonly notify: (scope: NativeChatQueueScope) => void) {}

  connect(source: Source): () => void {
    this.close()
    this.source = source
    const stop = source.subscribe((row) => {
      if (row.toBinding) {
        this.notify({ hostKey: 'local', binding: row.toBinding })
      }
    })
    this.unsubscribe = stop
    return () => {
      stop()
      if (this.unsubscribe === stop) {
        this.unsubscribe = undefined
        this.source = undefined
      }
    }
  }

  project(snapshot: NativeChatQueueSnapshot): NativeChatQueueSnapshot {
    if (!this.source) {
      return snapshot
    }
    return {
      ...snapshot,
      items: snapshot.items.map((item) => {
        if (item.origin?.direction !== 'request' || !item.turnId) {
          return item
        }
        const row = this.source?.get(item.origin.dmId)
        if (
          !row?.toBinding ||
          row.status === 'no_reply' ||
          row.requestItemId !== item.id ||
          (snapshot.binding.managedAgentId && snapshot.binding.managedAgentId !== row.toAgentId) ||
          row.fromAgentId !== item.origin.fromAgentId ||
          nativeChatQueueScopeKey({ hostKey: 'local', binding: row.toBinding }) !==
            nativeChatQueueScopeKey(snapshot)
        ) {
          return item
        }
        return {
          ...item,
          directReply: {
            targetName: row.fromName,
            state:
              row.status === 'replied'
                ? ('sent' as const)
                : row.status === 'failed'
                  ? ('failed' as const)
                  : row.status === 'unknown'
                    ? ('unknown' as const)
                    : ('waiting' as const),
            ...(row.errorCode ? { errorCode: row.errorCode } : {})
          }
        }
      })
    }
  }

  close(): void {
    this.unsubscribe?.()
    this.unsubscribe = undefined
    this.source = undefined
  }
}
