import { afterEach, expect, it, vi } from 'vitest'
import type { StudioPendingAction } from '../../shared/studio-pending-actions'
import type { StudioRuntimeParameters } from '../../shared/studio-runtime-parameters'
import { StudioPendingNotifications } from './studio-pending-notifications'

afterEach(() => vi.useRealTimers())
function fixture() {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-10-31T00:00:00Z'))
  let settings: StudioRuntimeParameters = {}
  const notify = vi.fn()
  const badge = vi.fn()
  const service = new StudioPendingNotifications({ settings: () => settings, notify, badge })
  const item = (id: string): StudioPendingAction => ({
    id,
    source: 'rooms',
    priority: 'blocking',
    actor: 'Agent',
    location: 'Room',
    summary: 'Approval',
    since: new Date().toISOString(),
    timeBasis: 'source',
    target: { kind: 'room_attention', roomId: 'room', attentionId: id, action: 'inspect' }
  })
  return {
    service,
    item,
    notify,
    badge,
    setSettings(value: StudioRuntimeParameters) {
      settings = value
      service.settingsChanged()
    }
  }
}

it('notifies the same approval once without an overdue repeat', () => {
  const f = fixture()
  const item = { ...f.item('approval-once'), approvalKind: 'organization' as const }
  f.service.update([item])
  vi.advanceTimersByTime(1000)
  expect(f.notify).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(24 * 60 * 60_000)
  f.service.update([item])
  vi.advanceTimersByTime(1000)
  expect(f.notify).toHaveBeenCalledTimes(1)
  f.service.close()
})

it('coalesces arrivals in one window and removes resolved items before delivery', () => {
  const f = fixture()
  const first = f.item('one'),
    second = f.item('two'),
    removed = f.item('removed')
  f.service.update([first, removed])
  vi.advanceTimersByTime(500)
  f.service.update([first, second])
  vi.advanceTimersByTime(500)
  expect(f.notify).toHaveBeenCalledExactlyOnceWith([first, second])
  expect(f.badge).toHaveBeenLastCalledWith(2)
  f.service.close()
  expect(f.badge).toHaveBeenLastCalledWith(0)
})

it('deduplicates repeated source changes and sends at most one overdue reminder', () => {
  const f = fixture(),
    item = f.item('one')
  f.service.update([item])
  vi.advanceTimersByTime(1000)
  f.service.update([item])
  vi.advanceTimersByTime(15 * 60_000)
  expect(f.notify).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(15 * 60_000)
  expect(f.notify).toHaveBeenCalledTimes(2)
  vi.advanceTimersByTime(24 * 60 * 60_000)
  expect(f.notify).toHaveBeenCalledTimes(2)
  f.service.close()
})

it('applies changed thresholds to the next deadline and cancels resolved reminders', () => {
  const f = fixture(),
    item = f.item('one')
  f.service.update([item])
  vi.advanceTimersByTime(1000)
  f.setSettings({ notificationDedupMinutes: 1, pendingOverdueMinutes: 2 })
  vi.advanceTimersByTime(119_000)
  expect(f.notify).toHaveBeenCalledTimes(2)
  const next = f.item('next')
  f.service.update([next])
  vi.advanceTimersByTime(1000)
  f.service.update([])
  vi.advanceTimersByTime(180_000)
  expect(f.notify).toHaveBeenCalledTimes(3)
  expect(vi.getTimerCount()).toBe(0)
  f.service.close()
})

it('honors the batch setting and avoids a duplicate for a briefly absent source item', () => {
  const f = fixture(),
    item = f.item('one')
  f.setSettings({ notificationBatchSeconds: 3 })
  f.service.update([item])
  vi.advanceTimersByTime(2999)
  expect(f.notify).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  f.service.update([])
  f.service.update([item])
  vi.advanceTimersByTime(3000)
  expect(f.notify).toHaveBeenCalledTimes(1)
  f.service.close()
})

it('applies a changed batch interval to the next pending notification decision', () => {
  const f = fixture(),
    item = f.item('one')
  f.setSettings({ notificationBatchSeconds: 30 })
  f.service.update([item])
  vi.advanceTimersByTime(500)
  f.setSettings({ notificationBatchSeconds: 1 })
  vi.advanceTimersByTime(500)
  expect(f.notify).toHaveBeenCalledExactlyOnceWith([item])
  f.service.close()
})

it('does not resend items already notified before a restart', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-10-31T00:00:00Z'))
  const notify = vi.fn()
  const sent = new Map([
    ['old-once', { count: 1, lastAt: Date.now() - 60_000 }],
    ['old-reminded', { count: 2, lastAt: Date.now() - 60_000 }]
  ])
  const service = new StudioPendingNotifications({
    settings: () => ({}),
    notify,
    badge: vi.fn(),
    history: (id) => sent.get(id) ?? null
  })
  const item = (id: string): StudioPendingAction => ({
    id,
    source: 'rooms',
    priority: 'blocking',
    actor: 'Agent',
    location: 'Room',
    summary: 'Approval',
    since: new Date().toISOString(),
    timeBasis: 'source',
    target: { kind: 'room_attention', roomId: 'room', attentionId: id, action: 'inspect' }
  })
  service.update([item('old-once'), item('old-reminded'), item('new')])
  vi.advanceTimersByTime(5_000)
  expect(notify).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ id: 'new' })])
  service.close()
})
