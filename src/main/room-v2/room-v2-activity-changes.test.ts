import { expect, it, vi } from 'vitest'
import { RoomV2ActivityChanges } from './room-v2-activity-changes'
it('invalidates only after the synchronous transaction boundary and coalesces writes', async () => {
  const changes = new RoomV2ActivityChanges()
  let committed = false
  const read = vi.fn(() => expect(committed).toBe(true))
  const unsubscribe = changes.subscribe(read)
  changes.invalidate()
  changes.invalidate()
  expect(read).not.toHaveBeenCalled()
  committed = true
  await Promise.resolve()
  expect(read).toHaveBeenCalledOnce()
  changes.invalidate()
  unsubscribe()
  changes.close()
  await Promise.resolve()
  expect(read).toHaveBeenCalledOnce()
})
