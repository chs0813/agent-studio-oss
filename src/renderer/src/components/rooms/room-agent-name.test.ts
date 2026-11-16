import { describe, expect, it, vi } from 'vitest'
import { roomAgentName } from './room-agent-name'

vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))

describe('room member names', () => {
  it('uses the registry name and shortens an unknown id', () => {
    const agents = new Map([['a', { displayName: 'Coder' }]])
    expect(roomAgentName(agents, 'a')).toBe('Coder')
    expect(roomAgentName(agents, 'managed-agent-21bb5a04-31b0')).toBe('Removed Agent ·4-31b0')
    expect(roomAgentName(undefined, '')).toBe('')
  })
})
