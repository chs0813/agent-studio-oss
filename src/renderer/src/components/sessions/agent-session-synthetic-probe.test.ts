import { describe, expect, it } from 'vitest'
import { isSyntheticProbeSession } from './agent-session-synthetic-probe'

describe('synthetic session presentation', () => {
  it('recognizes the same harness envelope independent of provider', () => {
    expect(
      isSyntheticProbeSession({
        focusSource: 'external_discovered',
        title: '=== SYSTEM CONTEXT === sys === CONVERSATION HISTORY === hist'
      })
    ).toBe(true)
    expect(
      isSyntheticProbeSession({
        focusSource: 'task_ephemeral',
        title: 'Any provider task'
      })
    ).toBe(true)
    expect(
      isSyntheticProbeSession({
        focusSource: 'external_discovered',
        title: '仅回复 STUDIO_CHAT_CANARY_CLAUDE_1790201467716。不要调用工具。'
      })
    ).toBe(true)
  })

  it('does not hide ordinary conversations merely because they discuss tests or context', () => {
    expect(
      isSyntheticProbeSession({
        focusSource: 'external_discovered',
        title: 'Please test the SYSTEM CONTEXT parser'
      })
    ).toBe(false)
    expect(
      isSyntheticProbeSession({
        focusSource: 'external_discovered',
        title: '=== SYSTEM CONTEXT === is a phrase in my document'
      })
    ).toBe(false)
    expect(
      isSyntheticProbeSession({
        focusSource: 'external_discovered',
        title: '请解释 STUDIO_CHAT_CANARY 的验收方法'
      })
    ).toBe(false)
  })
})
