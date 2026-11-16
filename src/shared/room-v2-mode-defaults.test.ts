import { describe, expect, it } from 'vitest'
import {
  ROOM_MODE_DEFAULTS,
  resolveRoomModeDefaults,
  roomModeLimits
} from './room-v2-mode-defaults'

describe('Room mode defaults', () => {
  it('falls back to 3 rounds, 10 messages and 10 asks, and clamps stored values', () => {
    expect(resolveRoomModeDefaults(undefined)).toEqual(ROOM_MODE_DEFAULTS)
    expect(
      resolveRoomModeDefaults({ discussionMaxRounds: 99, discussionMaxMessages: 'x', askLimit: 0 })
    ).toEqual({ discussionMaxRounds: 20, discussionMaxMessages: 10, askLimit: 1 })
  })

  it('lets a Room override each limit', () => {
    expect(roomModeLimits({ discussionMaxRounds: 5 }, ROOM_MODE_DEFAULTS)).toEqual({
      ...ROOM_MODE_DEFAULTS,
      discussionMaxRounds: 5
    })
  })
})
