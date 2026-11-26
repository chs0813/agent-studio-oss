import type { FeishuSupportConnection } from '../../shared/feishu-support-types'

export type FeishuMention = { openId: string; name: string }

export type FeishuChannelMessage = {
  messageId: string
  chatId: string
  chatType: string
  senderId?: string
  senderName?: string
  /** Feishu's message type (text, post, image, file…), for messages that carry no text. */
  rawContentType?: string
  content: string
  resources: { type: string; fileKey: string; fileName?: string }[]
  raw?: unknown
}

/** The slice of a Feishu bot connection the support service uses; the SDK sits behind it. */
export type FeishuBotChannel = {
  botName(): string | null
  connect(): Promise<void>
  disconnect(): Promise<void>
  listen(handlers: {
    message: (message: FeishuChannelMessage) => Promise<void>
    connection: (state: FeishuSupportConnection, error?: string) => void
  }): void
  send(
    chatId: string,
    markdown: string,
    replyTo?: string,
    mentions?: FeishuMention[]
  ): Promise<string>
  react(messageId: string, emoji: string): Promise<void>
  download(messageId: string, fileKey: string, kind: 'image' | 'file', path: string): Promise<void>
  chatName(chatId: string): Promise<string | null>
  /** The person's display name: the group's member list first, then the contact directory. */
  memberName(chatId: string, openId: string): Promise<string | null>
}
