import { afterEach, expect, it, vi } from 'vitest'
import { directMessagesFixture } from './studio-direct-messages.fixture'
import { findNativeChatFolderHolder } from '../native-chat/native-chat-folder-lock'
import { NativeChatMessageQueueStore } from '../native-chat/native-chat-message-queue-store'
import { AutomationInspectionTicks } from '../automations/automation-inspection-ticks'

const opened: ReturnType<typeof directMessagesFixture>[] = []
function fixture(ticks?: AutomationInspectionTicks) {
  const f = directMessagesFixture(6, ticks)
  opened.push(f)
  return f
}
afterEach(() => {
  for (const f of opened.splice(0)) {
    f.close()
  }
})
function hours(f: ReturnType<typeof fixture>, count: number) {
  for (let n = 0; n < count; n++) {
    f.advanceClock()
  }
}

it('closes unanswered DMs at 24h and cancels the unsent request without a sender turn', async () => {
  const f = fixture()
  const sent = await f.service.send(f.caller, 'to', 'question')
  hours(f, 23)
  f.emit()
  await Promise.resolve()
  expect(f.repository.directMessages.get(sent.dmId)?.status).toBe('queued')
  hours(f, 1)
  f.emit()
  await vi.waitFor(() =>
    expect(f.repository.directMessages.get(sent.dmId)?.status).toBe('no_reply')
  )
  expect(f.items.get(`studio-dm:${sent.dmId}:request`)?.status).toBe('cancelled')
  expect(f.repository.directMessages.get(sent.dmId)?.noticeItemId).toBe('notice-skipped:timeout')
  f.restart()
  f.emit()
  await Promise.resolve()
  expect(f.host.send).toHaveBeenCalledTimes(1)
  expect(f.repository.directMessages.listActive().map((row) => row.dmId)).not.toContain(sent.dmId)
})

it('forwards an already completed reply at the deadline instead of discarding it', async () => {
  const f = fixture()
  const sent = await f.service.send(f.caller, 'to', 'question')
  hours(f, 24)
  f.change(`studio-dm:${sent.dmId}:request`, {
    status: 'completed',
    turnId: 'answer',
    finalMessageId: 'final'
  })
  await vi.waitFor(() => expect(f.host.send).toHaveBeenCalledTimes(2))
  expect(f.host.send.mock.calls[1][3].direction).toBe('reply')
  expect(f.repository.directMessages.get(sent.dmId)?.status).not.toBe('no_reply')
})

it('uses the automation owner clock without waiting for a message event', async () => {
  const ticks = new AutomationInspectionTicks()
  const f = fixture(ticks)
  const sent = await f.service.send(f.caller, 'to', 'question')
  hours(f, 24)
  ticks.pulse(0)
  await vi.waitFor(() =>
    expect(f.repository.directMessages.get(sent.dmId)?.status).toBe('no_reply')
  )
  expect(f.host.send).toHaveBeenCalledTimes(1)
})

it('closes a busy unanswered DM without stopping the recipient native turn', async () => {
  const f = fixture()
  const sent = await f.service.send(f.caller, 'to', 'question')
  f.change(`studio-dm:${sent.dmId}:request`, { status: 'working', turnId: 'busy' })
  await Promise.resolve()
  hours(f, 24)
  f.emit()
  await vi.waitFor(() =>
    expect(f.repository.directMessages.get(sent.dmId)?.status).toBe('no_reply')
  )
  expect(f.host.release).not.toHaveBeenCalled()
  expect(f.items.get(`studio-dm:${sent.dmId}:request`)?.status).toBe('working')
})

it('keeps a real reply waiting for sender quota instead of expiring it', async () => {
  const f = fixture()
  const sent = await f.service.send(f.caller, 'to', 'question')
  f.change(`studio-dm:${sent.dmId}:request`, {
    status: 'completed',
    turnId: 'answer',
    finalMessageId: 'final'
  })
  await vi.waitFor(() => expect(f.host.send).toHaveBeenCalledTimes(2))
  f.change(`studio-dm:${sent.dmId}:reply`, {
    status: 'failed',
    failureKind: 'not_sent',
    errorCode: 'quota_exhausted'
  })
  hours(f, 24)
  f.emit()
  await vi.waitFor(() =>
    expect(f.repository.directMessages.get(sent.dmId)?.status).toBe('held_quota')
  )
  expect(f.host.send).toHaveBeenCalledTimes(2)
})

it('documents the queued-reply gap: unanswered-DM expiry does not release an unknown sender', async () => {
  const f = fixture()
  const sent = await f.service.send(f.caller, 'to', 'question')
  f.change(`studio-dm:${sent.dmId}:request`, {
    status: 'completed',
    turnId: 'answer',
    finalMessageId: 'final'
  })
  await vi.waitFor(() => expect(f.host.send).toHaveBeenCalledTimes(2))
  const reply = f.items.get(`studio-dm:${sent.dmId}:reply`)!
  const store = new NativeChatMessageQueueStore(':memory:')
  try {
    store.putScopeState(
      { hostKey: 'local', binding: { ...f.caller.binding, sessionId: 'unknown-room-turn' } },
      'unknown',
      reply.createdAt,
      'unknown-turn'
    )
    hours(f, 25)
    f.emit()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(f.repository.directMessages.get(sent.dmId)).toMatchObject({
      status: 'delivered',
      responseText: 'The exact final'
    })
    expect(f.items.get(`studio-dm:${sent.dmId}:reply`)?.status).toBe('queued')
    expect(
      findNativeChatFolderHolder(
        store,
        { hostKey: 'local', binding: f.caller.binding, origin: f.host.send.mock.calls[1][3] },
        Date.parse(reply.createdAt) + 25 * 3_600_000
      )
    ).toMatchObject({ managedAgentId: 'from', state: 'unknown' })
    expect(f.host.release).not.toHaveBeenCalled()
    expect(f.host.send).toHaveBeenCalledTimes(2)
  } finally {
    store.close()
  }
})

it('closes a timeout found long after a failed request without starting a notice turn', async () => {
  const f = fixture()
  const sent = await f.service.send(f.caller, 'to', 'question')
  f.change(`studio-dm:${sent.dmId}:request`, {
    status: 'failed',
    failureKind: 'execution',
    errorCode: 'native_cli_turn_interrupted'
  })
  f.restart()
  hours(f, 72)
  f.emit()
  await vi.waitFor(() =>
    expect(f.repository.directMessages.get(sent.dmId)).toMatchObject({
      status: 'no_reply',
      noticeItemId: 'notice-skipped:timeout'
    })
  )
  const notices = f.host.send.mock.calls.filter((call) => call[3].direction === 'notice')
  expect(notices.filter((call) => String(call[2]).endsWith(':timeout'))).toHaveLength(0)
  expect(f.repository.directMessages.listActive().map((row) => row.dmId)).not.toContain(sent.dmId)
})
