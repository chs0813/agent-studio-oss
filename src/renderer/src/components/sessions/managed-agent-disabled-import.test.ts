// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import {
  readLegacyManagedAgentInstances,
  writeLegacyManagedAgentInstances,
  MANAGED_AGENT_LEGACY_STORAGE_KEY
} from './managed-agent-legacy-cache'
const original = {
  id: 'existing',
  system: 'claude',
  displayName: 'Existing',
  workspaceId: 'workspace',
  workspacePath: '/repo',
  createdAt: '',
  lastOpenedAt: null,
  tabId: null
} as const
afterEach(() => window.localStorage.clear())
describe('legacy Agent lifecycle import', () => {
  it('preserves disabled and re-enabled identities during one-time registry import', () => {
    for (const disabled of [true, false]) {
      writeLegacyManagedAgentInstances([{ ...original, disabled }])
      expect(readLegacyManagedAgentInstances()).toEqual([{ ...original, disabled }])
    }
    writeLegacyManagedAgentInstances([original])
    expect(readLegacyManagedAgentInstances()).toEqual([original])
  })
  it('rejects malformed flags instead of silently activating an imported Agent', () => {
    window.localStorage.setItem(
      MANAGED_AGENT_LEGACY_STORAGE_KEY,
      JSON.stringify([{ ...original, disabled: 'yes' }])
    )
    expect(readLegacyManagedAgentInstances()).toEqual([])
  })
})
