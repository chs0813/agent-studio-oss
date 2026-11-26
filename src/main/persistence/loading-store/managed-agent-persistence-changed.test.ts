import { expect, it, vi } from 'vitest'
import type { PersistedState } from '../../../shared/persisted-state-types'
import { ManagedAgentPersistence } from './managed-agent-persistence'

it('tells listeners about every committed Agent change', () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only managedAgentInstances is read.
  const state = { managedAgentInstances: [] } as unknown as PersistedState
  const persistence = new ManagedAgentPersistence(state, {
    scheduleSave: () => undefined,
    flushOrThrow: () => undefined
  })
  const changed = vi.fn()
  const stop = persistence.onChanged(changed)
  persistence.upsert({
    id: 'a1',
    system: 'grok',
    displayName: 'Tester',
    workspaceId: 'global-floating-terminal',
    workspacePath: null,
    createdAt: '2026-10-25T00:00:00.000Z',
    lastOpenedAt: null,
    tabId: null
  })
  persistence.update('a1', { displayName: 'Renamed' })
  expect(changed).toHaveBeenCalledTimes(2)
  stop()
  persistence.update('a1', { displayName: 'Again' })
  expect(changed).toHaveBeenCalledTimes(2)
})

it('records the provider session an Agent is renewed away from', () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only managedAgentInstances is read.
  const state = { managedAgentInstances: [] } as unknown as PersistedState
  const persistence = new ManagedAgentPersistence(state, {
    scheduleSave: () => undefined,
    flushOrThrow: () => undefined
  })
  persistence.upsert({
    id: 'a1',
    system: 'claude',
    displayName: 'Manager',
    workspaceId: 'global-floating-terminal',
    workspacePath: null,
    createdAt: '2026-10-25T00:00:00.000Z',
    lastOpenedAt: null,
    tabId: null,
    providerSession: { key: 'session_id', id: 'old' }
  })
  persistence.update('a1', { displayName: 'Renamed' })
  expect(persistence.getInstances()[0].retiredProviderSessionIds).toBeUndefined()
  const renewed = persistence.update('a1', { providerSession: { key: 'session_id', id: 'new' } })
  expect(renewed?.retiredProviderSessionIds).toEqual(['old'])
  expect(persistence.getInstances()[0].retiredProviderSessionIds).toEqual(['old'])
})
