import { expect, it, vi } from 'vitest'
import type { StudioPendingActionCandidate } from '../../shared/studio-pending-actions'
import { StudioPendingActions, type StudioPendingActionReader } from './studio-pending-actions'

const item: StudioPendingActionCandidate = {
  id: 'approval',
  priority: 'approval',
  actor: 'Test',
  location: 'Room',
  summary: 'Approve',
  createdAt: null,
  target: { kind: 'room_attention', roomId: 'room', attentionId: 'approval', action: 'inspect' }
}

it('coalesces source events, uses no polling, and publishes removal after the source handles a request', async () => {
  let changed = () => {}
  const read = vi.fn(async () => [item])
  const cleanup = vi.fn()
  const source: StudioPendingActionReader = {
    read,
    subscribe: (listener) => {
      changed = listener
      return cleanup
    }
  }
  const service = new StudioPendingActions(new Map([['rooms', source]]))
  const updates = vi.fn()
  service.subscribe(updates)
  try {
    expect((await service.read()).items).toHaveLength(1)
    await service.read()
    expect(read).toHaveBeenCalledOnce()
    read.mockResolvedValue([])
    changed()
    changed()
    changed()
    expect((await service.read()).items).toEqual([])
    expect(read).toHaveBeenCalledTimes(2)
    expect(updates.mock.lastCall?.[0]).toMatchObject({ removed: ['rooms:approval'] })
  } finally {
    service.close()
  }
  changed()
  await service.read()
  expect(read).toHaveBeenCalledTimes(2)
  expect(cleanup).toHaveBeenCalledOnce()
})

it('does not publish an outdated read after the source changes while it is loading', async () => {
  let changed = () => {}
  let finish: (items: StudioPendingActionCandidate[]) => void = () => {}
  const pending = new Promise<StudioPendingActionCandidate[]>((resolve) => {
    finish = resolve
  })
  const read = vi.fn().mockReturnValueOnce(pending).mockResolvedValue([])
  const service = new StudioPendingActions(
    new Map([
      [
        'native',
        {
          read,
          subscribe: (listener) => {
            changed = listener
            return () => {}
          }
        }
      ]
    ])
  )
  const updates = vi.fn()
  service.subscribe(updates)
  try {
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce())
    changed()
    finish([item])
    expect((await service.read()).items).toEqual([])
    expect(updates).not.toHaveBeenCalled()
    expect(read).toHaveBeenCalledTimes(2)
  } finally {
    service.close()
  }
})
