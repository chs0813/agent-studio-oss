// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  emptyDirectoryGovernance,
  type ManagedAgentStructureWrite
} from '../../../../shared/managed-agent-directory-types'
import { ManagedAgentStructureEditor } from './ManagedAgentStructureEditor'
import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'
vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback
}))
afterEach(cleanup)
describe('organization node editor', () => {
  it('can create the first group with zero Agents', async () => {
    const save = vi.fn(async (_write: ManagedAgentStructureWrite) => undefined)
    render(
      <ManagedAgentStructureEditor
        snapshot={{ ...emptyDirectoryGovernance(), projects: [] }}
        target={null}
        onSave={save}
        onClose={vi.fn()}
      />
    )
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Studio Group' } })
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }))
    await waitFor(() => expect(save).toHaveBeenCalled())
    expect(save.mock.calls[0][0]).toMatchObject({
      expectedRevision: 0,
      organizationUnits: [{ name: 'Studio Group', kind: 'group', parentId: null }],
      appointments: []
    })
  })
  it('retains a rejected edit and never silently overwrites a concurrent revision', async () => {
    const save = vi.fn(async () => {
      throw new Error('managed_agent_directory_revision_conflict')
    })
    const close = vi.fn()
    render(
      <ManagedAgentStructureEditor
        snapshot={{ ...emptyDirectoryGovernance(), projects: [] }}
        target={null}
        onSave={save}
        onClose={close}
      />
    )
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Group' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByRole('alert')
    expect(screen.getByLabelText('Name')).toHaveValue('Group')
    expect(close).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(close).toHaveBeenCalledTimes(1)
  })
  it('renames a department without dropping its Room, function or routines', async () => {
    const save = vi.fn(async (_write: ManagedAgentStructureWrite) => undefined)
    const department = {
      id: 'd',
      name: 'Dept',
      kind: 'department',
      parentId: 'g',
      roomId: 'room-d',
      function: 'business_development',
      routines: []
    } as const
    render(
      <ManagedAgentStructureEditor
        snapshot={{
          ...emptyDirectoryGovernance(),
          projects: [],
          organizationUnits: [
            { id: 'g', name: 'Group', kind: 'group', parentId: null },
            { ...department, routines: [] }
          ]
        }}
        target={{ kind: 'unit', id: 'd' }}
        onSave={save}
        onClose={vi.fn()}
      />
    )
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'BD' } })
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }))
    await waitFor(() => expect(save).toHaveBeenCalled())
    expect(save.mock.calls[0]![0].organizationUnits.at(-1)).toEqual({
      ...department,
      name: 'BD'
    })
  })
  it('refuses to delete a parent and can remove a vacant leaf', async () => {
    const save = vi.fn(async (_write: ManagedAgentStructureWrite) => undefined)
    const snapshot = {
      ...emptyDirectoryGovernance(),
      projects: [],
      organizationUnits: [
        { id: 'g', name: 'Group', kind: 'group', parentId: null } as const,
        { id: 'd', name: 'Dept', kind: 'department', parentId: 'g' } as const
      ]
    }
    const rendered = render(
      <ManagedAgentStructureEditor
        snapshot={snapshot}
        target={{ kind: 'unit', id: 'g' }}
        onSave={save}
        onClose={vi.fn()}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Delete node' }))
    await screen.findByRole('alert')
    expect(save).not.toHaveBeenCalled()
    rendered.unmount()
    render(
      <ManagedAgentStructureEditor
        snapshot={snapshot}
        target={{ kind: 'unit', id: 'd' }}
        onSave={save}
        onClose={vi.fn()}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Delete node' }))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(save.mock.calls[0][0].organizationUnits.map((unit) => unit.id)).toEqual(['g'])
  })
  it('opens a new department for staffing and offers no post kind', async () => {
    const save = vi.fn(async (_write: ManagedAgentStructureWrite) => undefined)
    const created = vi.fn()
    const snapshot: ManagedAgentDirectorySnapshot = {
      ...emptyDirectoryGovernance(),
      projects: [],
      organizationUnits: [{ id: 'g', name: 'Group', kind: 'group', parentId: null }]
    }
    render(
      <ManagedAgentStructureEditor
        snapshot={snapshot}
        target={null}
        parentUnitId="g"
        onSave={save}
        onClose={vi.fn()}
        onCreated={created}
      />
    )
    const kind = screen.getByRole('combobox', { name: 'New node' })
    expect([...kind.querySelectorAll('option')].map((option) => option.value)).toEqual([
      'project',
      'department',
      'team'
    ])
    fireEvent.change(kind, { target: { value: 'department' } })
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Ops' } })
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }))
    await waitFor(() => expect(created).toHaveBeenCalledTimes(1))
    expect(save.mock.calls[0]![0].organizationUnits.at(-1)).toMatchObject({
      kind: 'department',
      name: 'Ops',
      parentId: 'g'
    })
    expect(created.mock.calls[0]![0]).toBe(save.mock.calls[0]![0].organizationUnits.at(-1)?.id)
  })
  it('creates a project department only from a chosen project', async () => {
    const createProjectDepartment = vi.fn(async () => ({ unitId: 'p' }))
    Object.assign(window, { api: { roomV2: { createProjectDepartment } } })
    const created = vi.fn()
    render(
      <ManagedAgentStructureEditor
        snapshot={{
          ...emptyDirectoryGovernance(),
          projects: [{ id: 'repo-1', displayName: 'Yongan' }],
          organizationUnits: [{ id: 'g', name: 'Group', kind: 'group', parentId: null }]
        }}
        target={null}
        parentUnitId="g"
        onSave={vi.fn()}
        onClose={vi.fn()}
        onCreated={created}
      />
    )
    const save = screen.getByRole('button', { name: /^Save$/ })
    expect(save).toBeDisabled()
    fireEvent.change(screen.getByRole('combobox', { name: 'Choose an existing project' }), {
      target: { value: 'repo-1' }
    })
    expect(screen.getByLabelText('Name')).toHaveValue('Yongan')
    fireEvent.click(save)
    await waitFor(() => expect(created).toHaveBeenCalledWith('p'))
    expect(createProjectDepartment).toHaveBeenCalledWith({
      parentId: 'g',
      name: 'Yongan',
      repoId: 'repo-1'
    })
  })
})
