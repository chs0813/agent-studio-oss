import { describe, expect, it } from 'vitest'
import { bindingManagedAgentId } from './managed-agent-binding-identity'

describe('bindingManagedAgentId', () => {
  it('binds every managed Agent id so its model, thinking level and permissions apply', () => {
    expect(bindingManagedAgentId({ id: 'a1', system: 'claude' })).toEqual({ managedAgentId: 'a1' })
  })

  it.each(['claude', 'codex', 'grok', 'hermes', 'antigravity'] as const)(
    'binds an adopted native %s Agent too',
    (system) => {
      expect(bindingManagedAgentId({ id: 'a1', system, nativeGroupKey: 'native:1' })).toEqual({
        managedAgentId: 'a1'
      })
    }
  )

  it.each(['workbuddy', 'openclaw'] as const)(
    'keeps an adopted native %s thread free of identity that could replace its session',
    (system) => {
      expect(bindingManagedAgentId({ id: 'a1', system, nativeGroupKey: 'native:1' })).toEqual({})
    }
  )

  it('still binds a Studio-created WorkBuddy or OpenClaw Agent', () => {
    expect(bindingManagedAgentId({ id: 'a1', system: 'workbuddy' })).toEqual({
      managedAgentId: 'a1'
    })
    expect(bindingManagedAgentId({ id: 'a1', system: 'openclaw' })).toEqual({
      managedAgentId: 'a1'
    })
  })
})
