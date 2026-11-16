import { beforeEach, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../shared/constants'
import { notifyStudioRuntimeEvents } from './studio-runtime-event-notifications'
import type { StudioRuntimeEvent } from '../../shared/studio-runtime-events'

const mocks = vi.hoisted(() => ({
  supported: vi.fn(() => true),
  authorization: vi.fn(async () => 'authorized'),
  deliver: vi.fn()
}))
vi.mock('electron', () => ({ Notification: { isSupported: mocks.supported } }))
vi.mock('./notification-authorization-status', () => ({
  readNotificationAuthorizationStatus: mocks.authorization
}))
vi.mock('./native-notification-delivery', () => ({ deliverNativeNotification: mocks.deliver }))
vi.mock('../i18n/main-i18n', () => ({
  translateMain: (_key: string, text: string, values?: { count: number }) =>
    text.replace('{{count}}', String(values?.count))
}))
beforeEach(() => {
  vi.clearAllMocks()
  mocks.authorization.mockResolvedValue('authorized')
})
const event: StudioRuntimeEvent = {
  id: 'event',
  at: '2026-10-31T00:00:00Z',
  kind: 'alert',
  level: 'warn',
  objectId: 'private-object',
  agentId: 'private-agent',
  roomId: null,
  sessionId: null,
  ticketId: null,
  state: 'active',
  reason: 'quota_paused'
}

it('aggregates findings into one native notice and routes clicks to the exact event', async () => {
  const settings = getDefaultSettings('/tmp/studio-events')
  settings.notifications.enabled = true
  const open = vi.fn()
  await notifyStudioRuntimeEvents(
    { getSettings: () => settings },
    [event, { ...event, id: 'second' }],
    open
  )
  expect(mocks.deliver).toHaveBeenCalledOnce()
  const args = mocks.deliver.mock.calls[0]
  expect(args?.[1].body).toContain('2')
  expect(JSON.stringify(args?.slice(0, 3))).not.toContain('private-agent')
  args?.[3]()
  expect(open).toHaveBeenCalledWith('event')
})
it('respects disabled notifications and OS authorization', async () => {
  const settings = getDefaultSettings('/tmp/studio-events')
  settings.notifications.enabled = false
  await notifyStudioRuntimeEvents({ getSettings: () => settings }, [event], vi.fn())
  expect(mocks.deliver).not.toHaveBeenCalled()
  settings.notifications.enabled = true
  mocks.authorization.mockResolvedValue('denied')
  await notifyStudioRuntimeEvents({ getSettings: () => settings }, [event], vi.fn())
  if (process.platform === 'darwin') {
    expect(mocks.deliver).not.toHaveBeenCalled()
  }
})
