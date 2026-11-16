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
