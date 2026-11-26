import { createLarkChannel } from '@larksuiteoapi/node-sdk'
import type { FeishuSupportBot } from '../../shared/feishu-support-types'
import type { FeishuBotChannel } from './feishu-support-channel'

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const MEMBER_LIST_TTL_MS = 5 * 60_000

/**
 * One bot over Feishu's long connection: no public URL. Group messages must @ the bot; direct
 * chats all arrive here and the support service decides who may reach the Agent.
 */
export function createFeishuLarkChannel(bot: FeishuSupportBot): FeishuBotChannel {
  const channel = createLarkChannel({
    appId: bot.appId,
    appSecret: bot.appSecret,
    transport: 'websocket',
    source: 'agent-studio',
    includeRawEvent: true,
    handshakeTimeoutMs: 20_000,
    loggerLevel: 2,
    policy: {
      requireMention: true,
      respondToMentionAll: false,
      dmMode: 'open'
    },
    safety: { staleMessageWindowMs: 30 * 60_000 }
  })
  const rosters = new Map<string, { at: number; names: Map<string, string> }>()
  const roster = async (chatId: string, openId: string) => {
    const cached = rosters.get(chatId)
    if (cached && (cached.names.has(openId) || Date.now() - cached.at < MEMBER_LIST_TTL_MS)) {
      return cached.names
    }
    const names = new Map<string, string>()
    let pageToken: string | undefined
    do {
      const page = await channel.rawClient.im.v1.chatMembers.get({
        path: { chat_id: chatId },
        params: { member_id_type: 'open_id', page_size: 100, page_token: pageToken }
      })
      for (const member of page.data?.items ?? []) {
        if (member.member_id && member.name) {
          names.set(member.member_id, member.name)
        }
      }
      pageToken = page.data?.has_more ? page.data.page_token : undefined
    } while (pageToken)
    rosters.set(chatId, { at: Date.now(), names })
    return names
  }
  return {
    botName: () => channel.botIdentity?.name ?? null,
    connect: () => channel.connect(),
    disconnect: () => channel.disconnect(),
    listen: (handlers) => {
      channel.on({
        message: (message) => handlers.message(message),
        error: (error) => handlers.connection('failed', errorText(error)),
        reconnecting: () => handlers.connection('reconnecting'),
        reconnected: () => handlers.connection('connected')
      })
    },
    send: async (chatId, markdown, replyTo, mentions) =>
      (
        await channel.send(
          chatId,
          { markdown },
          {
            replyTo,
            mentions: mentions?.map((person) => ({ key: person.openId, ...person }))
          }
        )
      ).messageId,
    react: async (messageId, emoji) => {
      await channel.addReaction(messageId, emoji)
    },
    download: async (messageId, fileKey, kind, path) => {
      const response = await channel.rawClient.im.v1.messageResource.get({
        path: { message_id: messageId, file_key: fileKey },
        params: { type: kind }
      })
      await response.writeFile(path)
    },
    chatName: async (chatId) => (await channel.getChatInfo(chatId)).name ?? null,
    memberName: async (chatId, openId) => {
      const fromRoster = await roster(chatId, openId).then(
        (names) => names.get(openId) ?? null,
        () => null
      )
      if (fromRoster) {
        return fromRoster
      }
      const user = await channel.rawClient.contact.v3.user
        .get({ path: { user_id: openId }, params: { user_id_type: 'open_id' } })
        .catch(() => null)
      return user?.data?.user?.name ?? null
    }
  }
}
