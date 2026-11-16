import { afterEach, expect, it, vi } from 'vitest'
import { AutomationInspectionTicks } from '../automations/automation-inspection-ticks'
import { directMessagesFixture } from './studio-direct-messages.fixture'
const cleanup: (() => void)[] = []
afterEach(() => cleanup.splice(0).forEach((close) => close()))
it('retries only definitely unsent temporary failures three times on the original queue item', async () => {
  const ticks = new AutomationInspectionTicks()
  const f = directMessagesFixture(6, ticks)
  cleanup.push(f.close)
  const retry = f.host.retry
  const result = await f.service.send(f.caller, 'to', '原任务')
  const key = `studio-dm:${result.dmId}:request`
  for (let attempt = 0; attempt < 3; attempt++) {
    f.change(key, { status: 'failed', failureKind: 'not_sent', errorCode: 'native_session_busy' })
    await vi.waitFor(() =>
      expect(f.repository.directMessages.get(result.dmId)?.status).toBe('queued')
    )
    expect(retry).toHaveBeenCalledTimes(attempt)
    f.advanceClock()
    ticks.pulse(Date.now() + attempt * 3_600_001)
    await vi.waitFor(() => expect(retry).toHaveBeenCalledTimes(attempt + 1))
  }
  f.change(key, { status: 'failed', failureKind: 'not_sent', errorCode: 'native_session_busy' })
  await vi.waitFor(() =>
    expect(f.repository.directMessages.get(result.dmId)?.status).toBe('failed')
  )
  expect(retry).toHaveBeenCalledTimes(3)
  expect(f.host.send.mock.calls.filter((call) => call[3].direction === 'request')).toHaveLength(1)
})
it.each(['execution', undefined] as const)(
  'does not replay a %s or uncertain failure',
  async (failureKind) => {
    const f = directMessagesFixture()
    cleanup.push(f.close)
    const retry = vi.fn()
    Object.assign(f.host, { retry })
    const result = await f.service.send(f.caller, 'to', '原任务')
    f.change(`studio-dm:${result.dmId}:request`, {
      status: 'unknown',
      failureKind,
      errorCode: 'native_session_busy',
      turnId: 'started'
    })
    await vi.waitFor(() =>
      expect(f.repository.directMessages.get(result.dmId)?.status).toBe('unknown')
    )
    expect(retry).not.toHaveBeenCalled()
  }
)
