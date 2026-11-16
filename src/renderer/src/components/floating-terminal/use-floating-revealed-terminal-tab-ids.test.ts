import { describe, expect, it } from 'vitest'
import { nextRevealedTerminalTabIds } from './use-floating-revealed-terminal-tab-ids'

describe('nextRevealedTerminalTabIds', () => {
  it('reveals nothing while the panel is closed, even for the active tab', () => {
    const revealed = new Set<string>()
    expect(nextRevealedTerminalTabIds(revealed, 'tab-a', false)).toBe(revealed)
  })

  it('reveals the active tab once the panel is open and keeps earlier reveals', () => {
    const first = nextRevealedTerminalTabIds(new Set(), 'tab-a', true)
    const second = nextRevealedTerminalTabIds(first, 'tab-b', true)
    expect([...second]).toEqual(['tab-a', 'tab-b'])
    expect(nextRevealedTerminalTabIds(second, 'tab-a', false)).toBe(second)
  })

  it('returns the same set when nothing changes', () => {
    const revealed = new Set(['tab-a'])
    expect(nextRevealedTerminalTabIds(revealed, 'tab-a', true)).toBe(revealed)
    expect(nextRevealedTerminalTabIds(revealed, null, true)).toBe(revealed)
  })
})
