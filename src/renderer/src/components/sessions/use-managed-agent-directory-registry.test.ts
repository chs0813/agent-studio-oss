// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { hydrateManagedAgentInstances, readManagedAgentInstances } from './managed-agent-registry'
import { useManagedAgentDirectoryRegistry } from './use-managed-agent-directory-registry'

vi.mock('./managed-agent-registry', () => ({
  hydrateManagedAgentInstances: vi.fn(),
  readManagedAgentInstances: vi.fn()
}))
const agent: ManagedAgentInstance = {
  id: 'a',
  displayName: 'Lin',
  system: 'codex',
  workspaceId: 'folder',
  workspacePath: null,
  createdAt: '2026-10-03T00:00:00Z',
  lastOpenedAt: null,
  tabId: null
}
beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(readManagedAgentInstances).mockReturnValue([agent])
  vi.mocked(hydrateManagedAgentInstances).mockResolvedValue([agent])
})
afterEach(cleanup)

it('refreshes identities from the existing canonical hydration route', async () => {
  const { result } = renderHook(useManagedAgentDirectoryRegistry)
  await waitFor(() => expect(result.current.registryLoading).toBe(false))
  const renamed = { ...agent, displayName: 'New name' }
  vi.mocked(hydrateManagedAgentInstances).mockResolvedValue([renamed])
  await act(async () => {
    await result.current.reloadRegistry()
  })
  expect(result.current.managedInstances).toEqual([renamed])
  expect(result.current.registryError).toBeNull()
  expect(hydrateManagedAgentInstances).toHaveBeenCalledTimes(2)
})

it('retains existing identities on failed refresh and clears the error only after success', async () => {
  const { result } = renderHook(useManagedAgentDirectoryRegistry)
  await waitFor(() => expect(result.current.registryLoading).toBe(false))
  vi.mocked(hydrateManagedAgentInstances).mockRejectedValueOnce(new Error('read_failed'))
  await act(async () => {
    await result.current.reloadRegistry()
  })
  expect(result.current.managedInstances).toEqual([agent])
  expect(result.current.registryError).not.toBeNull()
  await act(async () => {
    await result.current.reloadRegistry()
  })
  expect(result.current.registryError).toBeNull()
})
