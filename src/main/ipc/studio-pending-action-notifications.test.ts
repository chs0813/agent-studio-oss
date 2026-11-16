import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../shared/constants'
import type { StudioPendingAction } from '../../shared/studio-pending-actions'
import { createPendingActionNotifications } from './studio-pending-action-notifications'

const mocks = vi.hoisted(() => ({
  badge: vi.fn(),
  supported: vi.fn(),
  focused: vi.fn(),
  deliver: vi.fn(),
  authorization: vi.fn()
}))
vi.mock('electron', () => ({
  app: { setBadgeCount: mocks.badge },
  Notification: { isSupported: mocks.supported }
}))
vi.mock('./ui', () => ({ getTrustedUIRendererWindow: () => ({ isFocused: mocks.focused }) }))
vi.mock('./native-notification-delivery', () => ({ deliverNativeNotification: mocks.deliver }))
vi.mock('./notification-authorization-status', () => ({
  readNotificationAuthorizationStatus: mocks.authorization
}))
vi.mock('../i18n/main-i18n', () => ({
  translateMain: (_key: string, fallback: string, options?: { count: number }) =>
    fallback.replace('{{count}}', String(options?.count ?? ''))
}))

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers()
  mocks.supported.mockReturnValue(true)
  mocks.focused.mockReturnValue(false)
  mocks.authorization.mockResolvedValue('authorized')
  mocks.deliver.mockReturnValue({ delivered: true })
})
afterEach(() => vi.useRealTimers())
function fixture() {
  const settings = getDefaultSettings('/tmp')
  settings.notifications.enabled = true
  const item: StudioPendingAction = {
    id: 'exact-action',
    source: 'rooms',
    priority: 'blocking',
    actor: 'Agent',
    location: 'Room',
    summary: 'Private approval content',
    since: new Date().toISOString(),
    timeBasis: 'source',
    target: { kind: 'room_attention', roomId: 'room', attentionId: 'approval', action: 'inspect' }
  }
  let items = [item]
  const send = vi.fn()
  const service = createPendingActionNotifications(
    { getSettings: () => settings },
    {
      snapshot: () => ({ revision: 1, items, unavailableSources: [] })
    },
    send
  )
  return {
    service,
    item,
    settings,
    send,
    resolve() {
      items = []
      service.update([])
    }
  }
}

it('sends a foreground toast and badge without a system popup', async () => {
  const f = fixture()
  mocks.focused.mockReturnValue(true)
  f.settings.studioRuntimeParameters = { pendingToastSeconds: 9 }
  f.service.update([f.item])
  await vi.advanceTimersByTimeAsync(1000)
  expect(f.send).toHaveBeenCalledExactlyOnceWith({
    kind: 'new',
    ids: ['exact-action'],
    durationMs: 9000
  })
  expect(mocks.badge).toHaveBeenLastCalledWith(1)
  expect(mocks.deliver).not.toHaveBeenCalled()
  f.service.close()
})

it('reuses native delivery in the background and resolves the original action at click time', async () => {
  const f = fixture()
  f.service.update([f.item])
  await vi.advanceTimersByTimeAsync(1000)
  expect(mocks.deliver).toHaveBeenCalledOnce()
  expect(mocks.deliver.mock.calls[0][1]).toEqual({
    title: 'Needs you',
    body: '1 item(s) need your attention'
  })
  mocks.deliver.mock.calls[0][3]()
  expect(f.send).toHaveBeenLastCalledWith({ kind: 'open', ids: ['exact-action'], durationMs: 6000 })
  f.resolve()
  mocks.deliver.mock.calls[0][3]()
  expect(f.send).toHaveBeenLastCalledWith({ kind: 'open', ids: [], durationMs: 6000 })
  f.service.close()
})

it.each(['runtime', 'global', 'unsupported'])('honors the %s notification gate', async (gate) => {
  const f = fixture()
  if (gate === 'runtime') {
    f.settings.studioRuntimeParameters = { pendingSystemNotifications: false }
  }
  if (gate === 'global') {
    f.settings.notifications.enabled = false
  }
  if (gate === 'unsupported') {
    mocks.supported.mockReturnValue(false)
  }
  f.service.update([f.item])
  await vi.advanceTimersByTimeAsync(1000)
  expect(mocks.deliver).not.toHaveBeenCalled()
  expect(mocks.badge).toHaveBeenLastCalledWith(1)
  f.service.close()
})
