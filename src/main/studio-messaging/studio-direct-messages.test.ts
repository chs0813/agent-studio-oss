import { afterEach, expect, it, vi } from 'vitest'
import { directMessagesFixture, dmBinding } from './studio-direct-messages.fixture'

const opened: ReturnType<typeof directMessagesFixture>[] = []
const fixture = (limit?: number) => {
  const value = directMessagesFixture(limit)
  opened.push(value)
  return value
}
afterEach(() => {
  for (const f of opened.splice(0)) {
    f.close()
  }
})

it('queues into the private primary and returns one final to the exact caller thread', async () => {
  const f = fixture()
  const sent = await f.service.send(f.caller, 'to', 'question')
  expect(sent).toMatchObject({ status: 'queued', mode: 'thread' })
  expect(f.host.send.mock.calls[0][0]).toEqual(dmBinding('to'))
  const request = `studio-dm:${sent.dmId}:request`
  f.change(request, { status: 'completed', turnId: 'receiver-turn', finalMessageId: 'final-1' })
  await vi.waitFor(() => expect(f.host.send).toHaveBeenCalledTimes(2))
  expect(f.host.send.mock.calls[1][0]).toEqual(f.caller.binding)
  expect(f.host.send.mock.calls[1][3].direction).toBe('reply')
  f.change(`studio-dm:${sent.dmId}:reply`, {
    status: 'completed',
    turnId: 'sender-turn',
    finalMessageId: 'final-2'
  })
  await vi.waitFor(() => expect(f.repository.directMessages.get(sent.dmId)?.status).toBe('replied'))
  f.emit()
  await Promise.resolve()
  expect(f.host.send).toHaveBeenCalledTimes(2)
})

it('returns a Room-origin reply to the sender private chat without touching a Room', async () => {
  const f = fixture()
  const sent = await f.service.send({ ...f.caller, currentRoomId: 'room' }, 'to', 'question')
  expect(sent.replyDestination).toBe('private_chat')
  expect(f.repository.directMessages.get(sent.dmId)?.fromBinding).toEqual(dmBinding('from'))
})

it('admits a concurrent retry once, including after a repeated tool call', async () => {
  const f = fixture()
  const [a, b] = await Promise.all([
    f.service.send(f.caller, 'to', 'q'),
    f.service.send(f.caller, 'to', 'q')
  ])
  expect(a.dmId).toBe(b.dmId)
  await f.service.send(
    { ...f.caller, binding: { ...f.caller.binding, transcriptPath: '/new-discovered-record' } },
    'to',
    'q'
  )
  expect(f.host.send).toHaveBeenCalledTimes(1)
})

it('records no_reply without forwarding the opt-out answer', async () => {
  const f = fixture()
  f.host.final.mockResolvedValue('(无需回复)')
  const sent = await f.service.send(f.caller, 'to', 'q')
  f.change(`studio-dm:${sent.dmId}:request`, {
    status: 'completed',
    turnId: 'turn',
    finalMessageId: 'final'
  })
  await vi.waitFor(() =>
    expect(f.repository.directMessages.get(sent.dmId)?.status).toBe('no_reply')
  )
  expect(f.host.send).toHaveBeenCalledTimes(1)
})

it.each(['failed', 'unknown'] as const)(
  'notifies once for %s without repeating recipient execution',
  async (status) => {
    const f = fixture()
    const sent = await f.service.send(f.caller, 'to', 'q')
    f.change(`studio-dm:${sent.dmId}:request`, { status, errorCode: 'provider_uncertain' })
    await vi.waitFor(() => expect(f.host.send).toHaveBeenCalledTimes(2))
    expect(f.host.send.mock.calls[1][3].direction).toBe('notice')
    f.emit()
    await Promise.resolve()
    expect(f.host.send).toHaveBeenCalledTimes(2)
  }
)

it('releases a never-sent request so it stops blocking the recipient queue', async () => {
  const f = fixture()
  const sent = await f.service.send(f.caller, 'to', 'q')
  const key = `studio-dm:${sent.dmId}:request`
  f.change(key, {
    status: 'failed',
    failureKind: 'not_sent',
    errorCode: 'native_working_folder_missing'
  })
  await vi.waitFor(() => expect(f.items.get(key)?.status).toBe('cancelled'))
  expect(f.host.release).toHaveBeenCalledTimes(1)
  const row = f.repository.directMessages.get(sent.dmId)
  expect(row).toMatchObject({ status: 'failed', errorCode: 'native_working_folder_missing' })
  f.emit()
  await Promise.resolve()
  expect(f.host.send).toHaveBeenCalledTimes(2)
  expect(f.repository.directMessages.get(sent.dmId)?.errorCode).toBe(
    'native_working_folder_missing'
  )
})

it('keeps a failure that started executing blocking for human review', async () => {
  const f = fixture()
  const sent = await f.service.send(f.caller, 'to', 'q')
  const key = `studio-dm:${sent.dmId}:request`
  f.change(key, { status: 'failed', failureKind: 'execution', errorCode: 'provider_error' })
  await vi.waitFor(() => expect(f.host.send).toHaveBeenCalledTimes(2))
  expect(f.items.get(key)?.status).toBe('failed')
})

it('leaves quota-held requests to the queue owner and follows its confirmed successor', async () => {
  const f = fixture()
  const sent = await f.service.send(f.caller, 'to', 'q')
  const key = `studio-dm:${sent.dmId}:request`
  f.change(key, { status: 'failed', failureKind: 'not_sent', errorCode: 'quota_exhausted' })
  await vi.waitFor(() =>
    expect(f.repository.directMessages.get(sent.dmId)?.status).toBe('held_quota')
  )
  expect(f.host.send).toHaveBeenCalledTimes(1)
  f.change(key, {
    id: 'successor',
    status: 'completed',
    failureKind: undefined,
    errorCode: undefined,
    turnId: 'turn',
    finalMessageId: 'final'
  })
  await vi.waitFor(() => expect(f.host.send).toHaveBeenCalledTimes(2))
  expect(f.repository.directMessages.get(sent.dmId)?.requestItemId).toBe('successor')
})

it('pauses over-limit requests for the original approval and resumes only that request', async () => {
  const f = fixture(1)
  await f.service.send(f.caller, 'to', 'q1')
  const sent = await f.service.send({ ...f.caller, turnId: 'turn-2' }, 'to', 'q2')
  expect(sent.reason).toBe('studio_dm_limit_approval')
  expect(f.host.send).toHaveBeenCalledTimes(1)
  expect(f.approvals.request).toHaveBeenCalledTimes(1)
  f.emit()
  await Promise.resolve()
  expect(f.approvals.request).toHaveBeenCalledTimes(1)
  f.approve('approve')
  await vi.waitFor(() => expect(f.host.send).toHaveBeenCalledTimes(2))
})

it('declining an over-limit request never enqueues it', async () => {
  const f = fixture(1)
  await f.service.send(f.caller, 'to', 'q1')
  const sent = await f.service.send({ ...f.caller, turnId: 'turn-2' }, 'to', 'q2')
  f.approve('decline')
  await vi.waitFor(() =>
    expect(f.repository.directMessages.get(sent.dmId)?.errorCode).toBe(
      'studio_dm_approval_declined'
    )
  )
  expect(f.host.send).toHaveBeenCalledTimes(1)
})

it('rejects expired or mismatched tool identity before storing anything', async () => {
  const f = fixture()
  await expect(f.service.send({ ...f.caller, isCurrent: () => false }, 'to', 'q')).rejects.toThrow(
    'caller_denied'
  )
  await expect(
    f.service.send({ ...f.caller, binding: dmBinding('other') }, 'to', 'q')
  ).rejects.toThrow('caller_denied')
  expect(f.repository.directMessages.listActive()).toEqual([])
})

it('recovers an admitted reply after owner restart without admitting it again', async () => {
  const f = fixture()
  const sent = await f.service.send(f.caller, 'to', 'q')
  const admit = f.host.send.getMockImplementation()
  if (!admit) {
    throw new Error('fixture_admission_missing')
  }
  f.host.send.mockImplementationOnce(async (...args) => {
    const item = await admit(...args)
    f.service.close()
    return item
  })
  f.change(`studio-dm:${sent.dmId}:request`, {
    status: 'completed',
    turnId: 'turn',
    finalMessageId: 'final'
  })
  await vi.waitFor(() => expect(f.items.has(`studio-dm:${sent.dmId}:reply`)).toBe(true))
  expect(f.repository.directMessages.get(sent.dmId)?.replyItemId).toBeNull()
  f.restart()
  await vi.waitFor(() =>
    expect(f.repository.directMessages.get(sent.dmId)?.replyItemId).toBe(
      `studio-dm:${sent.dmId}:reply`
    )
  )
  expect(f.host.send).toHaveBeenCalledTimes(2)
  f.change(`studio-dm:${sent.dmId}:reply`, { status: 'completed' })
  await vi.waitFor(() => expect(f.repository.directMessages.get(sent.dmId)?.status).toBe('replied'))
  expect(f.host.send).toHaveBeenCalledTimes(2)
})
