import { describe, expect, it, vi } from 'vitest'
import { RoomV2NativeTurn } from './room-v2-native-turn'

describe('Room exact turn evidence', () => {
  it('lets an exact serialized adapter bind its working turn before terminal send receipt', async () => {
    const consume = vi.fn()
    const turn = new RoomV2NativeTurn(consume, true)
    let ready = false
    void turn.ready.then(() => {
      ready = true
    })
    const frame = {
      binding: { agent: 'grok' as const, sessionId: 's' },
      lifecycle: { state: 'working' as const, turnId: 'grok-turn', timestamp: 1 }
    }

    turn.receive(frame)
    await turn.ready
    expect(ready).toBe(true)
    expect(turn.turnId).toBe('grok-turn')
    expect(consume).toHaveBeenCalledExactlyOnceWith(frame)
    expect(() => turn.acknowledge('grok-turn')).not.toThrow()
    expect(() => turn.acknowledge('different-turn')).toThrow('room_native_turn_unconfirmed')
  })

  it('ignores uncorrelated session pushes even when they carry the current local turn label', () => {
    const consume = vi.fn()
    const turn = new RoomV2NativeTurn(consume)
    const frame = {
      binding: { agent: 'hermes' as const, sessionId: 's' },
      lifecycle: { state: 'completed' as const, turnId: 'current', timestamp: 1 }
    }
    turn.receive({ ...frame, correlation: 'session' })
    turn.acknowledge('current')
    turn.receive({ ...frame, correlation: 'session' })
    turn.receive({ binding: frame.binding, error: 'late old error', correlation: 'session' })
    expect(consume).not.toHaveBeenCalled()
    turn.receive(frame)
    expect(consume).toHaveBeenCalledExactlyOnceWith(frame)
  })
})
