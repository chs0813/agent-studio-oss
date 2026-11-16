// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  emptyDirectoryGovernance,
  type ManagedAgentStructureWrite
} from '../../../../shared/managed-agent-directory-types'
import { ManagedAgentStructureEditor } from './ManagedAgentStructureEditor'
import type { ManagedAgentDirectoryCreation } from './ManagedAgentDirectoryCreation'
import type { ComponentProps } from 'react'
vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback
}))
vi.mock('./ManagedAgentDirectoryCreation', () => ({
  ManagedAgentDirectoryCreation: (props: ComponentProps<typeof ManagedAgentDirectoryCreation>) => (
    <button
      type="button"
      onClick={() =>
        props.onCreated({
          id: 'b',
          displayName: 'New',
          system: 'codex',
          workspaceId: 'isolated',
          workspacePath: null,
          createdAt: '',
          lastOpenedAt: null,
          tabId: null
        })
      }
    >
      Create fixture
    </button>
  )
}))
afterEach(cleanup)
describe('organization node editor', () => {
  it('can create the first group with zero Agents', async () => {
    const save = vi.fn(async (_write: ManagedAgentStructureWrite) => undefined)
    render(
      <ManagedAgentStructureEditor
        snapshot={{ ...emptyDirectoryGovernance(), projects: [] }}
        agents={[]}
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
  it('requires a primary to be one of the appointed candidates and submits one write', async () => {
    const save = vi.fn(async (_write: ManagedAgentStructureWrite) => undefined)
    const snapshot = {
      ...emptyDirectoryGovernance(),
      projects: [],
      organizationUnits: [{ id: 'group', name: 'Studio', kind: 'group', parentId: null } as const]
    }
    render(
      <ManagedAgentStructureEditor
        snapshot={snapshot}
        agents={[{ id: 'a', displayName: 'Lin' }]}
        target={null}
        onSave={save}
        onClose={vi.fn()}
      />
    )
    fireEvent.change(screen.getByRole('combobox', { name: 'New node' }), {
      target: { value: 'role' }
    })
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Engineer' } })
    expect(screen.queryByRole('option', { name: 'Lin' })).toBeNull()
    fireEvent.click(screen.getByLabelText('Lin'))
    fireEvent.change(screen.getByLabelText('Primary Agent'), { target: { value: 'a' } })
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(save.mock.calls[0][0]).toMatchObject({
      roles: expect.arrayContaining([
        expect.objectContaining({
          name: 'Engineer',
          primaryAgentId: 'a',
          organizationUnitId: 'group'
        })
      ]),
      appointments: [expect.objectContaining({ projectId: null, agentIds: ['a'] })]
    })
  })
  it('edits reporting and responsibilities, and clears a removed primary', async () => {
    const save = vi.fn(async (_write: ManagedAgentStructureWrite) => undefined)
    const snapshot = {
      ...emptyDirectoryGovernance(),
      projects: [],
      organizationUnits: [{ id: 'g', name: 'Group', kind: 'group', parentId: null } as const],
      roles: [
        {
          id: 'dev',
          name: 'Dev',
          responsibilities: '',
          organizationUnitId: 'g',
          primaryAgentId: 'a'
        },
        { id: 'lead', name: 'Lead', responsibilities: '' }
      ],
      profiles: [
        {
          agentId: 'a',
          revision: 1,
          assignments: [{ projectId: null, roleIds: ['dev'], responsibilities: '' }]
        }
      ]
    }
    render(
      <ManagedAgentStructureEditor
        snapshot={snapshot}
        agents={[{ id: 'a', displayName: 'Lin' }]}
        target={{ kind: 'role', id: 'dev' }}
        onSave={save}
        onClose={vi.fn()}
      />
    )
    fireEvent.change(screen.getByLabelText('Reports to position'), { target: { value: 'lead' } })
    fireEvent.change(screen.getByLabelText('Responsibilities'), {
      target: { value: 'Build product' }
    })
    fireEvent.click(screen.getByLabelText('Lin'))
    expect(screen.getByLabelText('Primary Agent')).toHaveValue('')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(save).toHaveBeenCalled())
    expect(save.mock.calls[0][0].roles[1]).toMatchObject({
      id: 'dev',
      managerRoleId: 'lead',
      primaryAgentId: null,
      responsibilities: 'Build product'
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
        agents={[]}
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
        agents={[]}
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
        agents={[]}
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
        agents={[]}
        target={{ kind: 'unit', id: 'd' }}
        onSave={save}
        onClose={vi.fn()}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Delete node' }))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(save.mock.calls[0][0].organizationUnits.map((unit) => unit.id)).toEqual(['g'])
  })
  it('uses the native creation result as a candidate and updates the known directory revision', async () => {
    const snapshot = {
      ...emptyDirectoryGovernance(),
      projects: [],
      organizationUnits: [{ id: 'g', name: 'Group', kind: 'group', parentId: null } as const],
      roles: [{ id: 'dev', name: 'Dev', responsibilities: '', organizationUnitId: 'g' }]
    }
    const save = vi.fn(async (_write: ManagedAgentStructureWrite) => undefined)
    render(
      <ManagedAgentStructureEditor
        snapshot={snapshot}
        agents={[{ id: 'b', displayName: 'New' }]}
        target={{ kind: 'role', id: 'dev' }}
        onSave={save}
        onClose={vi.fn()}
        creation={{
          reload: vi.fn(async () => ({ ...snapshot, revision: 1 })),
          onInstancesChanged: vi.fn()
        }}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Create fixture' }))
    await waitFor(() => expect(screen.getByLabelText('New')).toBeChecked())
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(save).toHaveBeenCalled())
    expect(save.mock.calls[0][0]).toMatchObject({
      expectedRevision: 1,
      appointments: [{ roleId: 'dev', projectId: null, agentIds: ['b'] }]
    })
  })
})
