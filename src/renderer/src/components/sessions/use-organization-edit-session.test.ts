// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { emptyDirectoryGovernance } from '../../../../shared/managed-agent-directory-types'
import { useOrganizationEditSession } from './use-organization-edit-session'

vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback
}))
afterEach(cleanup)
const snapshot = { ...emptyDirectoryGovernance(), revision: 7, projects: [] }

it('undoes/redoes positional drafts and cancels without a write', () => {
  const write = vi.fn()
  const { result } = renderHook(() => useOrganizationEditSession('p', snapshot, write))
  act(() => result.current.start('layout'))
  act(() => result.current.edit((view) => ({ ...view, positions: [{ agentId: 'a', x: 2, y: 3 }] })))
  expect(result.current.dirty).toBe(true)
  act(() => result.current.undo())
  expect(result.current.session?.present.positions).toEqual([])
  expect(result.current.dirty).toBe(false)
  act(() => result.current.redo())
  expect(result.current.session?.present.positions).toEqual([{ agentId: 'a', x: 2, y: 3 }])
  act(() => result.current.cancel())
  expect(result.current.session).toBeNull()
  expect(write).not.toHaveBeenCalled()
})

it('keeps the original optimistic revision and draft after a conflict, not a fake save', async () => {
  const write = vi.fn().mockRejectedValue(new Error('managed_agent_directory_revision_conflict'))
  const { result, rerender } = renderHook(
    ({ value }) => useOrganizationEditSession('p', value, write),
    { initialProps: { value: snapshot } }
  )
  act(() => result.current.start('relations'))
  const relation = {
    id: 'r',
    kind: 'reports-to' as const,
    sourceAgentId: 'a',
    targetAgentId: 'b',
    active: true
  }
  act(() => result.current.edit((view) => ({ ...view, relations: [relation] })))
  rerender({ value: { ...snapshot, revision: 8 } })
  await act(async () => {
    await result.current.save()
  })
  expect(write).toHaveBeenCalledExactlyOnceWith({
    projectId: 'p',
    expectedRevision: 7,
    positions: [],
    relations: [relation]
  })
  expect(result.current.session?.present.relations).toEqual([relation])
  expect(result.current.error).toContain('draft is kept')
  expect(result.current.saved).toBe(false)
  act(() => result.current.start('relations', { ...snapshot, revision: 8 }))
  expect(result.current.session?.revision).toBe(8)
  expect(result.current.session?.present.relations).toEqual([])
})

it('clears only after an acknowledged save and keeps layout and relationships separate', async () => {
  const write = vi.fn().mockResolvedValue({ ...snapshot, revision: 8 })
  const { result } = renderHook(() => useOrganizationEditSession('p', snapshot, write))
  act(() => result.current.start('relations'))
  act(() =>
    result.current.edit((view) => ({
      ...view,
      relations: [
        { id: 'r', kind: 'collaborates-with', sourceAgentId: 'a', targetAgentId: 'b', active: true }
      ]
    }))
  )
  await act(async () => {
    await result.current.save()
  })
  expect(write.mock.calls[0][0].positions).toEqual([])
  expect(result.current.session).toBeNull()
  expect(result.current.saved).toBe(true)
  expect(result.current.error).toBe('')
})

it('omits old member coordinates from a new editable draft but preserves retired relationship history', () => {
  const view = {
    projectId: 'p',
    positions: [
      { agentId: 'a', x: 10, y: 20 },
      { agentId: 'b', x: 30, y: 40 }
    ],
    relations: [
      {
        id: 'r',
        kind: 'reports-to' as const,
        sourceAgentId: 'a',
        targetAgentId: 'b',
        active: false
      }
    ]
  }
  const latest = {
    ...snapshot,
    organizationViews: [view],
    profiles: [
      {
        agentId: 'b',
        revision: 1,
        assignments: [{ projectId: 'p', roleIds: [], responsibilities: '' }]
      }
    ]
  }
  const instances = ['a', 'b'].map((id) => ({
    id,
    displayName: id,
    system: 'codex' as const,
    workspaceId: 'folder',
    workspacePath: null,
    createdAt: '2026-10-03T00:00:00Z',
    lastOpenedAt: null,
    tabId: null
  }))
  const { result } = renderHook(() => useOrganizationEditSession('p', latest, vi.fn(), instances))
  act(() => result.current.start('layout'))
  expect(result.current.session?.present.positions).toEqual([{ agentId: 'b', x: 30, y: 40 }])
  expect(result.current.session?.present.relations).toEqual(view.relations)
  expect(latest.organizationViews[0].positions).toHaveLength(2)
})
