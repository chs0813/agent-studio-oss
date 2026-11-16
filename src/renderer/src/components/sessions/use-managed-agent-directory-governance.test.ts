// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { emptyDirectoryGovernance } from '../../../../shared/managed-agent-directory-types'
import { useManagedAgentDirectoryGovernance } from './use-managed-agent-directory-governance'

const getDirectory = vi.fn()
const saveProfile = vi.fn()
const saveRole = vi.fn()
beforeEach(() => {
  vi.resetAllMocks()
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { managedAgents: { getDirectory, saveProfile, saveRole } }
  })
})
afterEach(cleanup)

it('refreshes an open directory on an original owner notification and releases the listener', async () => {
  const first = { ...emptyDirectoryGovernance(), projects: [] }
  const changed = { ...first, revision: 1 }
  let listener = () => {}
  const unsubscribe = vi.fn()
  const onDirectoryChanged = vi.fn((callback: () => void) => {
    listener = callback
    return unsubscribe
  })
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { managedAgents: { getDirectory, onDirectoryChanged } }
  })
  getDirectory.mockResolvedValueOnce(first).mockResolvedValue(changed)
  const { result, unmount } = renderHook(useManagedAgentDirectoryGovernance)
  await waitFor(() => expect(result.current.snapshot).toEqual(first))
  act(() => listener())
  await waitFor(() => expect(result.current.snapshot).toEqual(changed))
  expect(onDirectoryChanged).toHaveBeenCalledTimes(1)
  unmount()
  expect(unsubscribe).toHaveBeenCalledTimes(1)
})

it('ignores an older delayed read after an acknowledged save and refetches canonical data', async () => {
  const first = { ...emptyDirectoryGovernance(), projects: [] }
  const saved = { ...first, revision: 2 }
  let resolveOlder: (value: typeof first) => void = () => {}
  const older = new Promise<typeof first>((resolve) => {
    resolveOlder = resolve
  })
  getDirectory.mockResolvedValueOnce(first).mockReturnValueOnce(older).mockResolvedValue(saved)
  saveProfile.mockResolvedValue(saved)
  const { result } = renderHook(useManagedAgentDirectoryGovernance)
  await waitFor(() => expect(result.current.snapshot).toEqual(first))
  let pending: ReturnType<typeof result.current.reload>
  act(() => {
    pending = result.current.reload()
  })
  await act(async () => {
    await result.current.saveProfile({ agentId: 'a', expectedRevision: 0, assignments: [] })
  })
  await act(async () => {
    resolveOlder(first)
    await pending
  })
  expect(result.current.snapshot).toEqual(saved)
  expect(getDirectory).toHaveBeenCalledTimes(3)
})

it('keeps acknowledged data with an error on failed refresh and retries without another store', async () => {
  const first = { ...emptyDirectoryGovernance(), projects: [] }
  getDirectory
    .mockResolvedValueOnce(first)
    .mockRejectedValueOnce(new Error('disk_unavailable'))
    .mockResolvedValue(first)
  const { result } = renderHook(useManagedAgentDirectoryGovernance)
  await waitFor(() => expect(result.current.snapshot).toEqual(first))
  await act(async () => {
    await result.current.reload()
  })
  expect(result.current.snapshot).toEqual(first)
  expect(result.current.error).not.toBe('')
  await act(async () => {
    await result.current.reload()
  })
  expect(result.current.error).toBe('')
  expect(result.current.loading).toBe(false)
})
