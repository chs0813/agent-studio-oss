import { describe, expect, it } from 'vitest'
import { availableManagedAgentName } from './managed-agent-name'

const named = (...names: string[]) => names.map((displayName) => ({ displayName }))

describe('a free 通讯录 name for a chat joining from its sidebar', () => {
  it('keeps the tab title when nobody uses it', () => {
    expect(availableManagedAgentName(named('Codex'), 'antigravity')).toBe('antigravity')
  })

  it('numbers a taken title, ignoring case and spacing', () => {
    expect(availableManagedAgentName(named('Antigravity', 'antigravity  2'), ' antigravity ')).toBe(
      'antigravity 3'
    )
  })

  it('stays within the name length limit and never returns an empty name', () => {
    expect(availableManagedAgentName([], 'x'.repeat(200)).length).toBeLessThanOrEqual(80)
    expect(availableManagedAgentName([], '   ')).toBe('Agent')
  })
})
