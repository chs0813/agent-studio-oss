import { describe, expect, it } from 'vitest'
import { NativeChatActiveTurnRegistry } from './native-chat-active-turn-registry'

const binding = { agent: 'claude' as const, sessionId: 'session-1' }

function lifecycle(
  state: 'working' | 'completed' | 'interrupted',
  turnId: string,
  timestamp: number
) {
  return { state, turnId, timestamp }
}

describe('NativeChatActiveTurnRegistry', () => {
  it('reports a running turn with its first working timestamp', () => {
    let now = 1_000
    const registry = new NativeChatActiveTurnRegistry(() => now)
    registry.observe({ binding, lifecycle: lifecycle('working', 'turn-1', 1_000) })
    now = 5_000
    registry.observe({ binding, lifecycle: lifecycle('working', 'turn-1', 5_000) })
    expect(registry.active(binding)).toEqual(lifecycle('working', 'turn-1', 1_000))
    expect(registry.active({ ...binding, sessionId: 'other' })).toBeNull()
  })

  it('forgets a turn once the provider completes or interrupts it', () => {
    const registry = new NativeChatActiveTurnRegistry(() => 0)
    registry.observe({ binding, lifecycle: lifecycle('working', 'turn-1', 0) })
    registry.observe({ binding, lifecycle: lifecycle('completed', 'turn-1', 1) })
    expect(registry.active(binding)).toBeNull()
    registry.observe({ binding, lifecycle: lifecycle('working', 'turn-2', 2) })
    registry.observe({ binding, lifecycle: lifecycle('interrupted', 'turn-2', 3) })
    expect(registry.active(binding)).toBeNull()
  })

  it('stops reporting a turn that has been silent too long', () => {
    let now = 0
    const registry = new NativeChatActiveTurnRegistry(() => now)
    registry.observe({ binding, lifecycle: lifecycle('working', 'turn-1', 0) })
    now = 9 * 60_000
    registry.observe({ binding, message: undefined })
    now = 18 * 60_000
    expect(registry.active(binding)).not.toBeNull()
    now = 30 * 60_000
    expect(registry.active(binding)).toBeNull()
  })
})
