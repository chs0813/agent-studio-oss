import { afterEach, expect, it, vi } from 'vitest'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import { directMessagesFixture } from './studio-direct-messages.fixture'
import {
  STUDIO_DM_REPLY_INTERRUPTED,
  STUDIO_DM_WITHDRAWN,
  readDirectMessageDelivery
} from './studio-direct-message-delivery'

const opened: ReturnType<typeof directMessagesFixture>[] = []
afterEach(() => {
  for (const f of opened.splice(0)) {
    f.close()
  }
})
const open = () => {
  const f = directMessagesFixture()
  opened.push(f)
  return f
}
const noticeText = (f: ReturnType<typeof directMessagesFixture>): string =>
  String(f.host.send.mock.calls.at(-1)?.[1] ?? '')

it('a request delivered before its turn was interrupted settles as no reply, not a failure', async () => {
  const f = open()
  const sent = await f.service.send(f.caller, 'to', 'q')
  f.host.delivery.mockResolvedValue('delivered')
  f.change(`studio-dm:${sent.dmId}:request`, {
    status: 'interrupted',
    errorCode: 'native_recovery_explicitly_abandoned'
  })
  await vi.waitFor(() => expect(f.host.send).toHaveBeenCalledTimes(2))
  expect(f.repository.directMessages.get(sent.dmId)).toMatchObject({
    status: 'no_reply',
    errorCode: STUDIO_DM_REPLY_INTERRUPTED
  })
  expect(noticeText(f)).toContain('你发给')
  expect(noticeText(f)).toContain('对方已收到')
})

it('a provably unsent request tells the sender it may be sent again', async () => {
  const f = open()
  const sent = await f.service.send(f.caller, 'to', 'q')
  f.change(`studio-dm:${sent.dmId}:request`, {
    status: 'failed',
    failureKind: 'not_sent',
    errorCode: 'quota_exhausted'
  })
  await vi.waitFor(() => expect(f.host.send).toHaveBeenCalledTimes(2))
  expect(noticeText(f)).toContain('对方没有收到')
  expect(noticeText(f)).toContain('可以重新发送')
})

it('an unconfirmed queue state waits for recovery without telling the sender anything', async () => {
  const f = open()
  const sent = await f.service.send(f.caller, 'to', 'q')
  f.change(`studio-dm:${sent.dmId}:request`, { status: 'unknown', errorCode: 'dispatch_failed' })
  await vi.waitFor(() => expect(f.repository.directMessages.get(sent.dmId)?.status).toBe('unknown'))
  f.emit()
  await Promise.resolve()
  expect(f.host.send).toHaveBeenCalledTimes(1)
  expect(f.host.delivery).not.toHaveBeenCalled()
})

it('a request the user withdrew before delivery is not suggested for automatic resend', async () => {
  const f = open()
  const sent = await f.service.send(f.caller, 'to', 'q')
  f.host.delivery.mockResolvedValue('absent')
  f.change(`studio-dm:${sent.dmId}:request`, {
    status: 'cancelled',
    cancellationSource: 'operator'
  })
  await vi.waitFor(() => expect(f.host.send).toHaveBeenCalledTimes(2))
  expect(f.repository.directMessages.get(sent.dmId)?.errorCode).toBe(STUDIO_DM_WITHDRAWN)
  expect(noticeText(f)).toContain('用户在投递前撤下')
  f.emit()
  await Promise.resolve()
  expect(f.host.delivery).toHaveBeenCalledTimes(1)
})

it('reads delivery from the recipient history and treats absence as proof only once idle', async () => {
  const f = open()
  const sent = await f.service.send(f.caller, 'to', 'q')
  const item = f.items.get(`studio-dm:${sent.dmId}:request`)
  if (!item) {
    throw new Error('request item missing')
  }
  const message = (text: string): NativeChatMessage => ({
    id: 'm',
    role: 'user',
    timestamp: null,
    source: 'transcript',
    blocks: [{ type: 'text', text }]
  })
  const adapter = (history: NativeChatMessage[], state: 'live' | 'exited') => ({
    readHistory: async () => history,
    inspectExecutionState: async () => state
  })
  expect(
    await readDirectMessageDelivery(
      adapter([message(`【私信｜来自 A｜${sent.dmId}】q`)], 'live'),
      item,
      sent.dmId
    )
  ).toBe('delivered')
  expect(await readDirectMessageDelivery(adapter([], 'live'), item, sent.dmId)).toBe('unverifiable')
  expect(await readDirectMessageDelivery(adapter([], 'exited'), item, sent.dmId)).toBe('absent')
  // Booked "not sent" (Claude writes the prompt, then refuses on its usage limit): the
  // recipient's history still decides, and an empty one proves absence without waiting.
  const refused = { ...item, status: 'failed' as const, failureKind: 'not_sent' as const }
  expect(
    await readDirectMessageDelivery(
      adapter([message(`【私信｜来自 A｜${sent.dmId}】q`)], 'live'),
      refused,
      sent.dmId
    )
  ).toBe('delivered')
  expect(await readDirectMessageDelivery(adapter([], 'live'), refused, sent.dmId)).toBe('absent')
})
