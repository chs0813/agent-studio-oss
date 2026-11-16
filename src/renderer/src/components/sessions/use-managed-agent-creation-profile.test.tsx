// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import {
  emptyDirectoryGovernance,
  type ManagedAgentDirectorySnapshot
} from '../../../../shared/managed-agent-directory-types'
import { useManagedAgentCreationProfile } from './use-managed-agent-creation-profile'

vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('retains the created department and seat when an Agent creation must be retried', async () => {
  let snapshot: ManagedAgentDirectorySnapshot = {
    ...emptyDirectoryGovernance(),
    projects: [],
    studioWorkspaceSystems: ['workbuddy']
  }
  const createDepartment = vi.fn(async () => {
    snapshot = {
      ...snapshot,
      revision: snapshot.revision + 1,
      organizationUnits: [
        { id: 'dev', name: 'Development', kind: 'department', parentId: null, leadRoleId: 'lead' }
      ],
      roles: [{ id: 'lead', name: 'Lead', responsibilities: '', organizationUnitId: 'dev' }]
    }
    return { unitId: 'dev' }
  })
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      managedAgents: { list: async () => [], getDirectory: async () => snapshot },
      roomV2: { createDepartment }
    }
  })
  const { result } = renderHook(() => useManagedAgentCreationProfile('workbuddy', null, true))
  await waitFor(() => expect(result.current.snapshot).not.toBeNull())
  act(() => result.current.setDepartment({ kind: 'new', name: 'Development' }))
  await act(async () => {
    const first = await result.current.resolveProfile(true)
    expect(first).toMatchObject({ expectedRevision: 1, assignments: [{ roleIds: ['lead'] }] })
  })
  expect(result.current.department).toEqual({ kind: 'existing', unitId: 'dev' })
  await act(async () => {
    const retry = await result.current.resolveProfile(false, 'repo')
    expect(retry).toMatchObject({
      expectedRevision: 1,
      assignments: [{ roleIds: ['lead'] }],
      workspacePreparation: { kind: 'permanent-worktree', departmentId: 'dev', repoId: 'repo' }
    })
  })
  expect(createDepartment).toHaveBeenCalledOnce()
})
