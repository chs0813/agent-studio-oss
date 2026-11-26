import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import type { FeishuBotChannel, FeishuChannelMessage } from './feishu-support-channel'
import { FeishuSupportConfigStore } from './feishu-support-config-store'
import { FeishuSupportService } from './feishu-support-service'
import { FeishuSupportState } from './feishu-support-state'

const cipher = {
  available: () => true,
  encrypt: (plaintext: string) => Buffer.from(Buffer.from(plaintext).toString('hex')),
  decrypt: (ciphertext: Buffer) => Buffer.from(ciphertext.toString(), 'hex').toString()
}

function fakeChannel() {
  const handlers: Parameters<FeishuBotChannel['listen']>[0][] = []
  const channel = {
    sent: [] as {
      chatId: string
      text: string
      replyTo?: string
      mentions?: { openId: string; name: string }[]
    }[],
    reacted: [] as string[],
    botName: () => 'PM Bot',
    connect: vi.fn(async () => {}),
    disconnect: vi.fn(async () => {}),
    listen: (next: Parameters<FeishuBotChannel['listen']>[0]) => void handlers.push(next),
    send: vi.fn(
      async (
        chatId: string,
        text: string,
        replyTo?: string,
        mentions?: { openId: string; name: string }[]
      ) => {
        channel.sent.push({ chatId, text, replyTo, ...(mentions?.length ? { mentions } : {}) })
        return `om_sent${channel.sent.length}`
      }
    ),
    react: vi.fn(async (messageId: string) => void channel.reacted.push(messageId)),
    download: vi.fn(async () => {}),
    chatName: vi.fn(async () => '客户售后群'),
    memberName: vi.fn(async (_chatId: string, openId: string) =>
      openId === 'ou_wang' ? '王小明' : null
    ),
    emit: (message: FeishuChannelMessage) => handlers[0].message(message)
  }
  return channel
}

const item = (value: { id: string; status: string }) => value as unknown as NativeChatQueueItem

const message = (overrides: Partial<FeishuChannelMessage> = {}): FeishuChannelMessage => ({
  messageId: 'om_1',
  chatId: 'oc_group',
  chatType: 'group',
  senderName: 'Alice',
  content: '登录页打不开',
  resources: [],
  raw: { tenant_key: 'ours', sender: { tenant_key: 'theirs' } },
  ...overrides
})

describe('FeishuSupportService', () => {
  let dir: string
  let channel: ReturnType<typeof fakeChannel>
  let deliver: ReturnType<typeof vi.fn>
  let items: Map<string, NativeChatQueueItem>
  let finals: Map<string, string | null>
  let notify: () => void
  let state: FeishuSupportState
  let service: FeishuSupportService

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'feishu-support-'))
    channel = fakeChannel()
    deliver = vi.fn(async () => {})
    items = new Map()
    finals = new Map()
    notify = () => {}
    state = new FeishuSupportState(join(dir, 'state.json'))
    service = new FeishuSupportService({
      config: new FeishuSupportConfigStore(dir, cipher),
      state,
      agents: () => [
        { id: 'pm-1', displayName: '永安' },
        { id: 'pm-2', displayName: '若水' }
      ],
      createChannel: () => channel as unknown as FeishuBotChannel,
      deliver: deliver as unknown as (agentId: string, text: string, key: string) => Promise<void>,
      queue: {
        find: (_agentId, key) => items.get(key) ?? null,
        final: async (item) => finals.get(item.id) ?? null,
        subscribe: (listener) => {
          notify = listener
          return () => {}
        }
      },
      attachmentsDirectory: join(dir, 'attachments'),
      log: () => {}
    })
    service.start()
    await service.save({ agentId: 'pm-1', appId: 'cli_abc', appSecret: 'secret', enabled: true })
  })

  afterEach(async () => {
    await service.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('delivers a customer @ into the agent session, acknowledges it, and owes a reply', async () => {
    await channel.emit(message())
    expect(deliver).toHaveBeenCalledTimes(1)
    const [agentId, text, key] = deliver.mock.calls[0] as [string, string, string]
    expect(agentId).toBe('pm-1')
    expect(key).toBe('feishu:cli_abc:om_1')
    expect(text).toContain('客户（外部组织）')
    expect(text).toContain('登录页打不开')
    expect(text).toContain('客户售后群')
    expect(channel.reacted).toEqual(['om_1'])
    expect(state.pending()).toEqual([
      { appId: 'cli_abc', agentId: 'pm-1', key, chatId: 'oc_group', messageId: 'om_1' }
    ])
  })

  it('answers a customer direct message with a hint and keeps it away from the agent', async () => {
    await channel.emit(message({ chatType: 'p2p', chatId: 'oc_dm' }))
    expect(deliver).not.toHaveBeenCalled()
    expect(state.pending()).toEqual([])
    expect(channel.sent).toEqual([
      { chatId: 'oc_dm', text: expect.stringContaining('项目群里 @我'), replyTo: 'om_1' }
    ])
    await expect(service.send('pm-1', { chatId: 'oc_dm', text: 'x' })).rejects.toThrow(
      'feishu_support_chat_unknown'
    )
  })

  it('delivers a direct message from our own people and replies in that chat', async () => {
    await channel.emit(
      message({
        chatType: 'p2p',
        chatId: 'oc_dm',
        senderName: '老板',
        raw: { tenant_key: 'ours', sender: { tenant_key: 'ours' } }
      })
    )
    expect(deliver).toHaveBeenCalledTimes(1)
    const text = (deliver.mock.calls[0] as [string, string, string])[1]
    expect(text).toContain('【飞书私信】')
    expect(text).toContain('我方成员')
    expect(channel.chatName).not.toHaveBeenCalled()
    expect(channel.reacted).toEqual(['om_1'])
    expect(state.pending()).toEqual([
      {
        appId: 'cli_abc',
        agentId: 'pm-1',
        key: 'feishu:cli_abc:om_1',
        chatId: 'oc_dm',
        messageId: 'om_1'
      }
    ])
    await expect(service.send('pm-1', { chatId: 'oc_dm', text: '进展' })).resolves.toEqual({
      messageId: 'om_sent1',
      chatName: '私信·老板'
    })
  })

  it('names the sender from the group roster, @s them in the reply, and lets the agent @ them later', async () => {
    await channel.emit(
      message({ senderName: undefined, senderId: 'ou_wang', content: '', rawContentType: 'post' })
    )
    const text = (deliver.mock.calls[0] as [string, string, string])[1]
    expect(text).toContain('发送人：王小明（客户（外部组织）；open_id: ou_wang）')
    expect(text).toContain('（无文字，消息类型：post）')
    items.set('feishu:cli_abc:om_1', item({ id: 'q1', status: 'completed' }))
    finals.set('q1', '收到，马上看。')
    notify()
    await vi.waitFor(() => expect(channel.sent).toHaveLength(1))
    expect(channel.sent[0]).toEqual({
      chatId: 'oc_group',
      text: '收到，马上看。',
      replyTo: 'om_1',
      mentions: [{ openId: 'ou_wang', name: '王小明' }]
    })
    await service.send('pm-1', { chatId: 'oc_group', text: '修好了', mentions: ['ou_wang'] })
    expect(channel.sent[1].mentions).toEqual([{ openId: 'ou_wang', name: '王小明' }])
    await expect(
      service.send('pm-1', { chatId: 'oc_group', text: 'x', mentions: ['ou_stranger'] })
    ).rejects.toThrow('feishu_support_person_unknown')
  })

  it('ignores a group message from an unknown chat type', async () => {
    await channel.emit(message({ chatType: 'topic' }))
    expect(deliver).not.toHaveBeenCalled()
    expect(channel.sent).toEqual([])
  })

  it('apologises in the group and drops the pending reply when delivery fails', async () => {
    deliver.mockRejectedValueOnce(new Error('no session'))
    await channel.emit(message())
    expect(state.pending()).toEqual([])
    expect(channel.sent).toHaveLength(1)
    expect(channel.sent[0]).toMatchObject({ chatId: 'oc_group', replyTo: 'om_1' })
  })

  it('forwards the final reply once, quoting the customer message', async () => {
    await channel.emit(message())
    const key = 'feishu:cli_abc:om_1'
    items.set(key, item({ id: 'q1', status: 'running' }))
    notify()
    await vi.waitFor(() => expect(channel.sent).toHaveLength(0))
    items.set(key, item({ id: 'q1', status: 'completed' }))
    finals.set('q1', '已修复，请刷新页面再试。')
    notify()
    notify()
    await vi.waitFor(() => expect(channel.sent).toHaveLength(1))
    expect(channel.sent[0]).toEqual({
      chatId: 'oc_group',
      text: '已修复，请刷新页面再试。',
      replyTo: 'om_1'
    })
    expect(state.pending()).toEqual([])
  })

  it('stays silent on the no-reply sentinel and explains an interrupted turn', async () => {
    await channel.emit(message())
    await channel.emit(message({ messageId: 'om_2' }))
    items.set('feishu:cli_abc:om_1', item({ id: 'q1', status: 'completed' }))
    finals.set('q1', '[不回复]')
    items.set('feishu:cli_abc:om_2', item({ id: 'q2', status: 'failed' }))
    notify()
    await vi.waitFor(() => expect(state.pending()).toEqual([]))
    expect(channel.sent).toHaveLength(1)
    expect(channel.sent[0].replyTo).toBe('om_2')
  })

  it('sends only to groups the bot has heard from', async () => {
    await expect(service.send('pm-1', { chatId: 'oc_group', text: 'hi' })).rejects.toThrow(
      'feishu_support_chat_unknown'
    )
    await channel.emit(message())
    await expect(service.send('pm-1', { chatId: 'oc_group', text: '进展' })).resolves.toEqual({
      messageId: 'om_sent1',
      chatName: '客户售后群'
    })
    await expect(service.send('pm-2', { chatId: 'oc_group', text: 'x' })).rejects.toThrow(
      'feishu_support_bot_missing'
    )
  })

  it('keeps one bot per agent and keeps the stored secret on update', async () => {
    await expect(
      service.save({ agentId: 'pm-1', appId: 'cli_other', appSecret: 's', enabled: true })
    ).rejects.toThrow('feishu_support_agent_has_bot')
    const status = await service.save({
      agentId: 'pm-1',
      appId: 'cli_abc',
      appSecret: '',
      enabled: false
    })
    expect(status.bots).toEqual([
      expect.objectContaining({ appId: 'cli_abc', connection: 'disabled' })
    ])
    expect(service.hasBot('pm-1')).toBe(false)
    const reread = new FeishuSupportConfigStore(dir, cipher).read()
    expect(reread.bots[0].appSecret).toBe('secret')
  })
})
