import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import type { NativeSessionAttachment } from '../../shared/native-session-attachments'
import type { NativeChatQueueScope } from '../../shared/native-chat-message-queue'
import type { NativeChatMessageQueueStore } from './native-chat-message-queue-store'

export type NativeChatMessageQueueDependencies = {
  databasePath: string
  adapters: ReadonlyMap<string, NativeSessionAdapter>
  now?: () => Date
  validateAttachments?: (input: unknown) => Promise<NativeSessionAttachment[]>
  maxOpenItemsPerScope?: number
  maxOpenItemsTotal?: number
  /** Checked before each send so a deleted folder fails with its own reason, not spawn ENOENT. */
  workingFolderExists?: (path: string) => Promise<boolean>
}

export type NativeChatQueueOwner = {
  store: NativeChatMessageQueueStore
  adapters: ReadonlyMap<string, NativeSessionAdapter>
  now: () => Date
  isClosed: () => boolean
  emit: (scope: NativeChatQueueScope) => void
  requestDrain: (scopeKey: string) => void
  /** Finished and running tool calls of the chat's reply in progress. */
  toolSnapshot?: (scopeKey: string) => { finished: string[]; running: string[] }
}
