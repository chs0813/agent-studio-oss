import { describe, expect, it } from 'vitest'
import { isSessionAgent, isNativeOnlySessionAgent } from './session-agent'
import { isTuiAgent } from './tui-agent-config'

describe('native and terminal session identity', () => {
  it('accepts WorkBuddy chat without advertising a terminal executable', () => {
    expect(isSessionAgent('workbuddy')).toBe(true)
    expect(isNativeOnlySessionAgent('workbuddy')).toBe(true)
    expect(isTuiAgent('workbuddy')).toBe(false)
  })

  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'])(
    'preserves existing terminal identity %s',
    (agent) => {
      expect(isSessionAgent(agent)).toBe(true)
      expect(isNativeOnlySessionAgent(agent)).toBe(false)
    }
  )

  it.each(['unregistered-provider', null, undefined, {}])(
    'rejects invalid identity %s',
    (agent) => {
      expect(isSessionAgent(agent)).toBe(false)
      expect(isNativeOnlySessionAgent(agent)).toBe(false)
    }
  )
})
