// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import {
  emptyDirectoryGovernance,
  type ManagedAgentDirectorySnapshot
} from '../../../../shared/managed-agent-directory-types'
import type { StudioPermissionCatalogEntry } from '../../../../shared/studio-role-permissions'
import { ManagedAgentRolePermissions } from './ManagedAgentRolePermissions'

vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback
}))
afterEach(cleanup)

const snapshot: ManagedAgentDirectorySnapshot = {
  ...emptyDirectoryGovernance(),
  projects: [],
  revision: 17,
  roles: [
    {
      id: 'engineer',
      name: 'Engineer',
      responsibilities: 'Deliver reviewed work',
      permissionSchemaVersion: 1,
      permissions: { studio_appoint: 'deny' }
    }
  ]
}
const catalog: StudioPermissionCatalogEntry[] = [
  {
    id: 'studio_appoint',
    label: 'Appoint an Agent',
    group: 'organization',
    risk: 'medium',
    description: 'Appoint an Agent to an existing post.',
    applicableSystems: ['claude', 'codex'],
    toolNames: ['studio_appoint'],
    roleEditable: true,
    defaultResolver: 'original_owner'
  },
  {
    id: 'execution.command',
    label: 'Run a command',
    group: 'execution',
    risk: 'high',
    description: 'Native command controls apply.',
    applicableSystems: [],
    toolNames: [],
    roleEditable: false,
    defaultResolver: 'original_owner'
  }
]

function mount(save = vi.fn(async () => {}), readCatalog = vi.fn(async () => catalog)) {
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { managedAgents: { permissionCatalog: readCatalog } }
  })
  const view = render(
    <ManagedAgentRolePermissions
      snapshot={snapshot}
      roleId="engineer"
      disabled={false}
      onSave={save}
    />
  )
  return { save, readCatalog, view }
}

it('previews a permission change and commits it through the original directory revision', async () => {
  const { save, readCatalog } = mount()
  const select = await screen.findByRole('combobox', { name: 'Appoint an Agent' })
  fireEvent.click(screen.getByRole('button', { name: 'Execution' }))
  await screen.findByText('Run a command')
  expect(screen.queryByRole('combobox', { name: 'Run a command' })).toBeNull()
  fireEvent.change(select, { target: { value: 'approval' } })
  fireEvent.click(screen.getByRole('button', { name: 'Preview changes' }))
  expect(save).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Save for next turn' }))
  await waitFor(() => expect(save).toHaveBeenCalledOnce())
  expect(save).toHaveBeenCalledWith({
    expectedRevision: 17,
    roles: [
      {
        ...snapshot.roles[0],
        permissionSchemaVersion: 1,
        permissions: { studio_appoint: 'approval' }
      }
    ],
    organizationUnits: [],
    structurePositions: [],
    appointments: []
  })
  expect(readCatalog).toHaveBeenCalledOnce()
})

it('removes a role override when inheritance is selected instead of inventing an allow flag', async () => {
  const { save } = mount()
  const select = await screen.findByRole('combobox', { name: 'Appoint an Agent' })
  fireEvent.change(select, { target: { value: 'inherit' } })
  fireEvent.click(screen.getByRole('button', { name: 'Preview changes' }))
  fireEvent.click(screen.getByRole('button', { name: 'Save for next turn' }))
  await waitFor(() => expect(save).toHaveBeenCalledOnce())
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      roles: [expect.objectContaining({ permissions: {}, permissionSchemaVersion: 1 })]
    })
  )
})

it('keeps a failed directory save visible and does not silently retry or claim success', async () => {
  const { save } = mount(
    vi.fn(async () => {
      throw new Error('managed_agent_directory_revision_conflict')
    })
  )
  const select = await screen.findByRole('combobox', { name: 'Appoint an Agent' })
  fireEvent.change(select, { target: { value: 'allow' } })
  fireEvent.click(screen.getByRole('button', { name: 'Preview changes' }))
  fireEvent.click(screen.getByRole('button', { name: 'Save for next turn' }))
  await screen.findByRole('alert')
  expect(save).toHaveBeenCalledOnce()
})

it('does not let a failed catalog load turn into an editable permission list', async () => {
  const { save } = mount(
    undefined,
    vi.fn(async () => {
      throw new Error('catalog unavailable')
    })
  )
  await screen.findByRole('alert')
  expect(screen.queryByRole('combobox')).toBeNull()
  expect(screen.getByRole('button', { name: 'Preview changes' }).hasAttribute('disabled')).toBe(
    true
  )
  expect(save).not.toHaveBeenCalled()
})

it('retains an unsaved change on a concurrent directory update and requires explicit refresh', async () => {
  const { save, view } = mount()
  const select = await screen.findByRole('combobox', { name: 'Appoint an Agent' })
  fireEvent.change(select, { target: { value: 'approval' } })
  view.rerender(
    <ManagedAgentRolePermissions
      snapshot={{ ...snapshot, revision: 18 }}
      roleId="engineer"
      disabled={false}
      onSave={save}
    />
  )
  await screen.findByRole('alert')
  expect(select.getAttribute('value') ?? Reflect.get(select, 'value')).toBe('approval')
  expect(screen.getByRole('button', { name: 'Preview changes' }).hasAttribute('disabled')).toBe(
    true
  )
  expect(save).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(Reflect.get(select, 'value')).toBe('deny')
})
