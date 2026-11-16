// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  emptyDirectoryGovernance,
  type ManagedAgentStructureWrite
} from '../../../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { ManagedAgentStructureInspector } from './ManagedAgentStructureInspector'
vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback
}))
afterEach(cleanup)

const agent = (id: string, system: ManagedAgentInstance['system']): ManagedAgentInstance => ({
  id,
  displayName: id.toUpperCase(),
  system,
  workspaceId: 'w',
  workspacePath: null,
  createdAt: '',
  lastOpenedAt: null,
  tabId: null
})
const snapshot = {
  ...emptyDirectoryGovernance(),
  revision: 4,
  projects: [],
  organizationUnits: [
    { id: 'dept', name: 'Engineering', kind: 'department' as const, parentId: null }
  ],
  roles: [
    {
      id: 'dev',
      name: 'Developer',
      responsibilities: 'Build',
      organizationUnitId: 'dept',
      primaryAgentId: 'b'
    }
  ],
  profiles: ['a', 'b'].map((agentId) => ({
    agentId,
    revision: 1,
    assignments: [{ projectId: null, roleIds: ['dev'], responsibilities: '' }]
  }))
}

describe('organization node inspector', () => {
  it('preserves an unsaved model tier when an unrelated directory revision changes', async () => {
    const props = {
      agents: [agent('a', 'codex'), agent('b', 'claude')],
      target: { kind: 'role' as const, id: 'dev' },
      disabled: false,
      onSave: vi.fn(async () => undefined),
      onEdit: vi.fn(),
      onAddChild: vi.fn()
    }
    const view = render(<ManagedAgentStructureInspector {...props} snapshot={snapshot} />)
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Models' }), { button: 0, ctrlKey: false })
    const tier = await screen.findByRole('combobox', { name: 'Post tier' })
    fireEvent.change(tier, { target: { value: 'strong' } })
    view.rerender(
      <ManagedAgentStructureInspector {...props} snapshot={{ ...snapshot, revision: 5 }} />
    )
    expect(screen.getByRole('combobox', { name: 'Post tier' })).toHaveValue('strong')
  })
  it('opens a seated Agent’s profile from its seat', () => {
    const onOpenAgent = vi.fn()
    render(
      <ManagedAgentStructureInspector
        snapshot={snapshot}
        agents={[agent('a', 'codex'), agent('b', 'claude')]}
        target={{ kind: 'role', id: 'dev' }}
        disabled={false}
        onSave={vi.fn(async () => undefined)}
        onEdit={vi.fn()}
        onAddChild={vi.fn()}
        onOpenAgent={onOpenAgent}
      />
    )
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Personnel' }), {
      button: 0,
      ctrlKey: false
    })
    fireEvent.click(screen.getAllByTitle('Open this Agent’s profile')[1]!)
    expect(onOpenAgent).toHaveBeenCalledWith('a')
  })

  it('lists a position’s seats lead first and staffs it without the edit dialog', async () => {
    const save = vi.fn(async (_write: ManagedAgentStructureWrite) => undefined)
    render(
      <ManagedAgentStructureInspector
        snapshot={snapshot}
        agents={[agent('a', 'codex'), agent('b', 'claude'), agent('c', 'hermes')]}
        target={{ kind: 'role', id: 'dev' }}
        disabled={false}
        onSave={save}
        onEdit={vi.fn()}
        onAddChild={vi.fn()}
      />
    )
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Personnel' }), {
      button: 0,
      ctrlKey: false
    })
    const seats = [...document.querySelectorAll('[data-structure-seat]')].map((node) =>
      node.getAttribute('data-structure-seat')
    )
    expect(seats).toEqual(['b', 'a'])

    fireEvent.click(screen.getByRole('button', { name: 'Make lead' }))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(save.mock.calls[0]![0]).toMatchObject({
      expectedRevision: 4,
      roles: [expect.objectContaining({ id: 'dev', primaryAgentId: 'a' })],
      appointments: [{ roleId: 'dev', projectId: null, agentIds: ['a', 'b'] }]
    })

    fireEvent.change(screen.getByLabelText('Add an existing Agent'), { target: { value: 'c' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2))
    expect(save.mock.calls[1]![0].appointments).toEqual([
      { roleId: 'dev', projectId: null, agentIds: ['a', 'b', 'c'] }
    ])
  })

  it('clears the lead when the lead leaves the post', async () => {
    const save = vi.fn(async (_write: ManagedAgentStructureWrite) => undefined)
    render(
      <ManagedAgentStructureInspector
        snapshot={snapshot}
        agents={[agent('a', 'codex'), agent('b', 'claude')]}
        target={{ kind: 'role', id: 'dev' }}
        disabled={false}
        onSave={save}
        onEdit={vi.fn()}
        onAddChild={vi.fn()}
      />
    )
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Personnel' }), {
      button: 0,
      ctrlKey: false
    })
    fireEvent.click(screen.getByRole('button', { name: 'Remove from post B' }))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(save.mock.calls[0]![0]).toMatchObject({
      roles: [expect.objectContaining({ primaryAgentId: null })],
      appointments: [{ roleId: 'dev', projectId: null, agentIds: ['a'] }]
    })
  })
})

describe('loose positions', () => {
  it('places a position saved before the tree under a chosen unit', async () => {
    const save = vi.fn(async (_write: ManagedAgentStructureWrite) => undefined)
    render(
      <ManagedAgentStructureInspector
        snapshot={{
          ...snapshot,
          roles: [{ id: 'loose', name: 'Reviewer', responsibilities: '' }]
        }}
        agents={[]}
        target={{ kind: 'role', id: 'loose' }}
        disabled={false}
        onSave={save}
        onEdit={vi.fn()}
        onAddChild={vi.fn()}
      />
    )
    fireEvent.change(screen.getByLabelText('Department'), { target: { value: 'dept' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]!)
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(save.mock.calls[0]![0]).toMatchObject({
      roles: [expect.objectContaining({ id: 'loose', organizationUnitId: 'dept' })],
      appointments: []
    })
  })
})
