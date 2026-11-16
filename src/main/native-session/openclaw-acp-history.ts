import type { NativeChatMessage } from '../../shared/native-chat-types'
import { message } from './openclaw-acp-support'

/**
 * Collects OpenClaw `session/load` text replay into normal Native Chat turns.
 * The ACP bridge emits text chunks, not a transcript object, so role changes
 * delimit prose segments. Native thought/tool items retain their identities
 * through appendActivity, including completion updates during replay.
 */
export class OpenClawAcpHistoryReplay {
  private messages: NativeChatMessage[] = []
  private role: NativeChatMessage['role'] | null = null
  private text = ''
  private replaying = false

  constructor(private readonly sessionId: string) {}

  begin(): void {
    this.messages = []
    this.role = null
    this.text = ''
    this.replaying = true
  }

  isReplaying(): boolean {
    return this.replaying
  }

  append(role: NativeChatMessage['role'], text: string, replace: boolean): void {
    if (this.role !== role || replace) {
      this.flush()
      this.role = role
      this.text = text
      return
    }
    this.text = `${this.text}${text}`
  }

  finish(): NativeChatMessage[] {
    this.replaying = false
    this.flush()
    return this.messages
  }

  clear(): void {
    this.messages = []
    this.role = null
    this.text = ''
    this.replaying = false
  }

  appendActivity(message: NativeChatMessage): void {
    this.flush()
    const index = this.messages.findIndex((row) => row.id === message.id)
    if (index === -1) {
      this.messages.push(message)
    } else {
      this.messages[index] = message
    }
  }

  private flush(): void {
    if (this.role && this.text) {
      this.messages.push(
        message(`openclaw-history:${this.sessionId}:${this.messages.length}`, this.role, this.text)
      )
    }
    this.role = null
    this.text = ''
  }
}
