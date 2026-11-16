import { describe, expect, it, vi } from 'vitest'
import { recordWorkshopChange } from './studio-workshop-runtime-events'

const append = vi.hoisted(() => vi.fn())
const readOwner = vi.hoisted(() => vi.fn())
vi.mock('../startup/studio-orchestration-owner', () => ({
  readStudioOrchestrationOwner: readOwner
}))

describe('workshop WP6 original event owner', () => {
  it('reads the current ready owner per call without ensuring a Room or repository', () => {
    const change = {
      kind: 'organization' as const,
      objectId: 'real-unit',
      state: 'configured',
      reason: 'media_workshop_template' as const
    }
    readOwner.mockReturnValue(null)
    expect(recordWorkshopChange(change)).toBe(false)
    readOwner.mockReturnValue({
      currentRoomV2: () => ({
        getStatus: () => ({ ready: true }),
        repository: { runtimeEvents: { append } }
      })
    })
    expect(recordWorkshopChange(change)).toBe(true)
    expect(append).toHaveBeenCalledWith(
      expect.objectContaining({
        ...change,
        agentId: null,
        roomId: null,
        ticketId: null,
        level: 'info'
      })
    )
    readOwner.mockReturnValue({ currentRoomV2: () => ({ getStatus: () => ({ ready: false }) }) })
    expect(recordWorkshopChange(change)).toBe(false)
    expect(append).toHaveBeenCalledTimes(1)
  })
})
