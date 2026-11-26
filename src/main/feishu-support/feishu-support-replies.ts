import type {
  NativeChatQueueItem,
  NativeChatQueueStatus
} from '../../shared/native-chat-message-queue'
import { FEISHU_NO_REPLY } from './feishu-support-envelope'
import type { FeishuPendingReply, FeishuSupportState } from './feishu-support-state'

export type FeishuReplyQueue = {
  find(agentId: string, key: string): NativeChatQueueItem | null
  final(item: NativeChatQueueItem): Promise<string | null>
  subscribe(listener: () => void): () => void
}

const STOPPED: readonly NativeChatQueueStatus[] = ['failed', 'cancelled', 'interrupted']
const STOPPED_TEXT = '这条消息的处理中断了，负责人会尽快跟进。'

/**
 * Sends the final reply of each turn a Feishu message started back to its group, quoting that
 * message and @-mentioning whoever sent it. Each reply is sent at most once: it leaves the pending list before it is sent.
 */
export class FeishuReplyForwarder {
  private stopListening: (() => void) | null = null
  private running = false
  private again = false

  constructor(
    private readonly deps: {
      queue: FeishuReplyQueue
      state: FeishuSupportState
      send: (
        appId: string,
        chatId: string,
        text: string,
        replyTo: string,
        mentions?: { openId: string; name: string }[]
      ) => Promise<string>
      log: (message: string) => void
    }
  ) {}

  start(): void {
    this.stopListening ??= this.deps.queue.subscribe(() => void this.sweep())
    void this.sweep()
  }

  stop(): void {
    this.stopListening?.()
    this.stopListening = null
  }

  async sweep(): Promise<void> {
    if (this.running) {
      this.again = true
      return
    }
    this.running = true
    try {
      do {
        this.again = false
        for (const entry of this.deps.state.pending()) {
          await this.settle(entry)
        }
      } while (this.again)
    } finally {
      this.running = false
    }
  }

  private async settle(entry: FeishuPendingReply): Promise<void> {
    const item = this.deps.queue.find(entry.agentId, entry.key)
    if (!item || (item.status !== 'completed' && !STOPPED.includes(item.status))) {
      return
    }
    let text = STOPPED_TEXT
    if (item.status === 'completed') {
      const reply = await this.deps.queue.final(item).catch(() => null)
      text = reply?.trim() ?? ''
    }
    this.deps.state.removePending(entry.key)
    if (!text || text === FEISHU_NO_REPLY) {
      return
    }
    await this.deps
      .send(entry.appId, entry.chatId, text, entry.messageId, entry.sender ? [entry.sender] : [])
      .catch((error: unknown) => {
        this.deps.log(`reply to ${entry.chatId} failed: ${String(error)}`)
      })
  }
}
