import { mkdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import type {
  FeishuSupportBot,
  FeishuSupportBotStatus,
  FeishuSupportSaveInput,
  FeishuSupportStatus
} from '../../shared/feishu-support-types'
import type {
  FeishuBotChannel,
  FeishuChannelMessage,
  FeishuMention
} from './feishu-support-channel'
import type { FeishuSupportConfigStore } from './feishu-support-config-store'
import {
  FEISHU_DIRECT_CUSTOMER_HINT,
  feishuInboundText,
  feishuSenderIsInternal
} from './feishu-support-envelope'
import type { FeishuSupportSessionTools } from './feishu-support-tool'
import { FeishuReplyForwarder, type FeishuReplyQueue } from './feishu-support-replies'
import type { FeishuSupportState } from './feishu-support-state'

type Agent = { id: string; displayName: string; disabled?: boolean }

export type FeishuSupportDependencies = {
  config: FeishuSupportConfigStore
  state: FeishuSupportState
  agents: () => readonly Agent[]
  createChannel: (bot: FeishuSupportBot) => FeishuBotChannel
  /** Puts the text into the Agent's own private session, once per key. */
  deliver: (agentId: string, text: string, key: string) => Promise<void>
  queue: FeishuReplyQueue
  attachmentsDirectory: string
  onChanged?: (status: FeishuSupportStatus) => void
  log?: (message: string) => void
}

type Live = Pick<FeishuSupportBotStatus, 'connection' | 'error'> & {
  channel: FeishuBotChannel
}

const MAX_ATTACHMENTS = 5

/**
 * Feishu support groups for project managers: each bot belongs to one Agent. An @ to the bot in a
 * group enters that Agent's private session; the turn's final reply goes back to the group.
 */
export class FeishuSupportService implements FeishuSupportSessionTools {
  private readonly live = new Map<string, Live>()
  private readonly replies: FeishuReplyForwarder
  private closed = false

  constructor(private readonly deps: FeishuSupportDependencies) {
    this.replies = new FeishuReplyForwarder({
      queue: deps.queue,
      state: deps.state,
      send: (appId, chatId, text, replyTo, mentions) =>
        this.channelFor(appId).send(chatId, text, replyTo, mentions),
      log: (message) => this.log(message)
    })
  }

  start(): void {
    this.replies.start()
    for (const bot of this.bots().filter((entry) => entry.enabled)) {
      this.open(bot)
    }
  }

  async close(): Promise<void> {
    this.closed = true
    this.replies.stop()
    await Promise.all([...this.live.keys()].map((appId) => this.shut(appId)))
  }

  status(): FeishuSupportStatus {
    const agents = this.deps.agents().filter((agent) => !agent.disabled)
    return {
      available: this.deps.config.available,
      agents: agents.map((agent) => ({
        id: agent.id,
        name: agent.displayName
      })),
      bots: this.bots().map((bot) => {
        const live = this.live.get(bot.appId)
        return {
          agentId: bot.agentId,
          agentName: agents.find((agent) => agent.id === bot.agentId)?.displayName ?? null,
          appId: bot.appId,
          enabled: bot.enabled,
          connection: bot.enabled ? (live?.connection ?? 'connecting') : 'disabled',
          botName: live?.channel.botName() ?? null,
          error: live?.error ?? null
        }
      })
    }
  }

  async save(input: FeishuSupportSaveInput): Promise<FeishuSupportStatus> {
    const bots = this.bots()
    const existing = bots.find((bot) => bot.appId === input.appId.trim())
    const appSecret = input.appSecret.trim() || existing?.appSecret || ''
    if (!this.deps.agents().some((agent) => agent.id === input.agentId && !agent.disabled)) {
      throw new Error('feishu_support_agent_unavailable')
    }
    if (bots.some((bot) => bot.agentId === input.agentId && bot.appId !== input.appId.trim())) {
      throw new Error('feishu_support_agent_has_bot: one bot per Agent')
    }
    const bot = {
      agentId: input.agentId,
      appId: input.appId.trim(),
      appSecret,
      enabled: input.enabled
    }
    this.deps.config.write({
      bots: [...bots.filter((entry) => entry.appId !== bot.appId), bot]
    })
    await this.shut(bot.appId)
    if (bot.enabled) {
      this.open(bot)
    }
    return this.changed()
  }

  async remove(appId: string): Promise<FeishuSupportStatus> {
    this.deps.config.write({
      bots: this.bots().filter((bot) => bot.appId !== appId)
    })
    await this.shut(appId)
    return this.changed()
  }

  hasBot(agentId: string): boolean {
    return this.bots().some((bot) => bot.agentId === agentId && bot.enabled)
  }

  async send(
    agentId: string,
    input: { chatId: string; text: string; replyToMessageId?: string; mentions?: string[] }
  ): Promise<{ messageId: string; chatName: string | null }> {
    const bot = this.bots().find((entry) => entry.agentId === agentId && entry.enabled)
    if (!bot) {
      throw new Error('feishu_support_bot_missing')
    }
    const chats = this.deps.state.chats(bot.appId)
    if (!(input.chatId in chats)) {
      throw new Error('feishu_support_chat_unknown: only chats your bot has received messages from')
    }
    const people = this.deps.state.people(bot.appId, input.chatId)
    const mentions: FeishuMention[] = []
    for (const openId of new Set(input.mentions ?? [])) {
      const name = people[openId]
      if (!name) {
        throw new Error(
          `feishu_support_person_unknown: ${openId} has not sent a message in this chat`
        )
      }
      mentions.push({ openId, name })
    }
    const messageId = await this.channelFor(bot.appId).send(
      input.chatId,
      input.text,
      input.replyToMessageId,
      mentions
    )
    return { messageId, chatName: chats[input.chatId] ?? null }
  }

  /**
   * One @ to the bot in a group, or a direct message from one of our own people: it enters the
   * Agent's session, acknowledged with a reaction. A customer's direct message only gets a hint.
   */
  async receive(bot: FeishuSupportBot, message: FeishuChannelMessage): Promise<void> {
    const direct = message.chatType === 'p2p'
    if ((!direct && message.chatType !== 'group') || this.closed) {
      return
    }
    const channel = this.channelFor(bot.appId)
    const internal = feishuSenderIsInternal(message.raw)
    if (direct && !internal) {
      await channel
        .send(message.chatId, FEISHU_DIRECT_CUSTOMER_HINT, message.messageId)
        .catch((error: unknown) => this.log(`direct hint failed: ${String(error)}`))
      return
    }
    const key = `feishu:${bot.appId}:${message.messageId}`
    const senderId = message.senderId?.startsWith('ou_') ? message.senderId : null
    const senderName =
      message.senderName ??
      (senderId ? await channel.memberName(message.chatId, senderId).catch(() => null) : null)
    this.log(
      `message ${message.messageId} in ${message.chatType} from ${internal ? 'member' : 'customer'}` +
        ` (${senderName ? 'name known' : 'name unknown'}, type ${message.rawContentType ?? '?'})`
    )
    const chatName = direct
      ? `私信·${senderName ?? '我方成员'}`
      : await channel.chatName(message.chatId).catch(() => null)
    const text = feishuInboundText({
      direct,
      messageId: message.messageId,
      chatId: message.chatId,
      chatName,
      senderName,
      senderId,
      contentType: message.rawContentType ?? null,
      internal,
      content: message.content,
      attachments: await this.download(channel, message)
    })
    this.deps.state.rememberChat(bot.appId, message.chatId, chatName)
    if (senderId) {
      this.deps.state.rememberPerson(bot.appId, message.chatId, senderId, senderName ?? '对方')
    }
    this.deps.state.addPending({
      appId: bot.appId,
      agentId: bot.agentId,
      key,
      chatId: message.chatId,
      messageId: message.messageId,
      ...(senderId && !direct ? { sender: { openId: senderId, name: senderName ?? '' } } : {})
    })
    void channel.react(message.messageId, 'OnIt').catch(() => {})
    try {
      await this.deps.deliver(bot.agentId, text, key)
    } catch (error) {
      this.deps.state.removePending(key)
      this.log(`delivery failed for ${bot.agentId}: ${String(error)}`)
      await channel
        .send(
          message.chatId,
          direct
            ? '抱歉，这条消息暂时没能送到负责人，请稍后再发一次。'
            : '抱歉，这条消息暂时没能送到负责人，请稍后再 @ 我一次。',
          message.messageId
        )
        .catch(() => {})
    }
  }

  private async download(channel: FeishuBotChannel, message: FeishuChannelMessage) {
    const files = message.resources.filter((entry) => ['image', 'file'].includes(entry.type))
    if (!files.length) {
      return []
    }
    const directory = join(this.deps.attachmentsDirectory, basename(message.messageId))
    mkdirSync(directory, { recursive: true })
    const paths: string[] = []
    for (const [index, file] of files.slice(0, MAX_ATTACHMENTS).entries()) {
      const name =
        basename(file.fileName ?? '') || `${index + 1}${file.type === 'image' ? '.png' : ''}`
      const path = join(directory, `${index + 1}-${name}`)
      const kind = file.type === 'image' ? 'image' : 'file'
      await channel.download(message.messageId, file.fileKey, kind, path).then(
        () => paths.push(path),
        (error: unknown) => this.log(`attachment ${file.fileKey} failed: ${String(error)}`)
      )
    }
    return paths
  }

  private open(bot: FeishuSupportBot): void {
    const channel = this.deps.createChannel(bot)
    const live: Live = { channel, connection: 'connecting', error: null }
    this.live.set(bot.appId, live)
    channel.listen({
      message: (message) => this.receive(bot, message),
      connection: (connection, error) => {
        Object.assign(live, { connection, error: error ?? null })
        this.changed()
      }
    })
    channel.connect().then(
      () => {
        Object.assign(live, { connection: 'connected', error: null })
        this.changed()
      },
      (error: unknown) => {
        Object.assign(live, { connection: 'failed', error: String(error) })
        this.changed()
      }
    )
  }

  private async shut(appId: string): Promise<void> {
    const live = this.live.get(appId)
    this.live.delete(appId)
    await live?.channel.disconnect().catch(() => {})
  }

  private channelFor(appId: string): FeishuBotChannel {
    const live = this.live.get(appId)
    if (!live) {
      throw new Error('feishu_support_bot_offline')
    }
    return live.channel
  }

  private bots(): FeishuSupportBot[] {
    try {
      return this.deps.config.read().bots
    } catch (error) {
      this.log(`config unreadable: ${String(error)}`)
      return []
    }
  }

  private changed(): FeishuSupportStatus {
    const status = this.status()
    this.deps.onChanged?.(status)
    return status
  }

  private log(message: string): void {
    ;(this.deps.log ?? console.warn)(`[feishu-support] ${message}`)
  }
}
