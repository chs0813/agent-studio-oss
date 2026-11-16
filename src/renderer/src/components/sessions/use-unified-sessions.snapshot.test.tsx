// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useUnifiedSessions } from './use-unified-sessions'
import { buildRuntimeSourceEntry } from './build-runtime-source-entry'
import type * as AiVaultReader from './read-ai-vault-sessions'
import {
  sharedRuntimeEntriesBySystem,
  sharedRuntimeWatermarkBySystem,
  sharedSessionSnapshots
} from './unified-session-cache'

const originalApi = Object.getOwnPropertyDescriptor(window, 'api')

vi.mock('@/store', () => ({ useAppStore: { getState: () => ({ agentStatusByPaneKey: {} }) } }))
vi.mock('./managed-agent-registry', () => ({
  readManagedAgentInstances: () => [],
  buildManagedLiveRuntimeBindings: () => new Map()
}))
vi.mock('./read-ai-vault-sessions', async (original) => ({
  ...(await original<typeof AiVaultReader>()),
  readAiVaultSessions: async () => ({
    sessions: [],
    bindings: new Map(),
    resumeMetadata: new Map(),
    settled: true
  })
}))

afterEach(() => {
  cleanup()
  if (originalApi) {
    Object.defineProperty(window, 'api', originalApi)
  } else {
    Reflect.deleteProperty(window, 'api')
  }
  sharedRuntimeEntriesBySystem.clear()
  sharedRuntimeWatermarkBySystem.clear()
  sharedSessionSnapshots.clear()
})

it('removes native records absent from the next snapshot while preserving other provider cache rows', async () => {
  const list = vi
    .fn()
    .mockResolvedValueOnce({
      ok: true,
      list_mode: 'snapshot',
      sessions: [{ session_id: 'native-sid', title: 'Original', cwd: '/original/project' }]
    })
    .mockResolvedValueOnce({ ok: true, list_mode: 'snapshot', sessions: [] })
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      sessionRuntime: {
        capabilities: async () => ({ workbuddy: { capabilities: ['list'] } }),
        systems: async () => ['workbuddy'],
        list
      }
    }
  })
  const { result } = renderHook(() =>
    useUnifiedSessions({ selectedSystem: 'workbuddy', hideTemporary: false })
  )
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(sharedRuntimeEntriesBySystem.get('workbuddy')?.[0]?.sessionId).toBe('native-sid')
  const codexRows = [buildRuntimeSourceEntry({ session_id: 'other-native-sid' }, 'codex')]
  sharedRuntimeEntriesBySystem.set('codex', codexRows)
  await act(async () => result.current.refresh())
  expect(sharedRuntimeEntriesBySystem.get('workbuddy')).toEqual([])
  expect(sharedRuntimeEntriesBySystem.get('codex')).toEqual(codexRows)
  expect(result.current.error).toBeNull()
})
