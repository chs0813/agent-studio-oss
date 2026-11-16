// @vitest-environment happy-dom
import type { ComponentProps } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import type { AgentSessionManagedAgentDialog } from '../sessions/AgentSessionManagedAgentDialog'
import { openManagedAgent } from '../sessions/managed-agent-open'
import { createIndependentManagedAgentWorktree } from '../sessions/managed-agent-worktree'
import { stageWorkshopSkillTask } from './workshop-skill-task'
import { WorkshopRoleAgents } from './WorkshopRoleAgents'

vi.mock('./workshop-skill-task', () => ({ stageWorkshopSkillTask: vi.fn() }))

const fixture = vi.hoisted(() => {
  const instances: ManagedAgentInstance[] = []
  return {
    state: {
      activeWorktreeId: 'workspace-a',
      openSettingsPage: vi.fn(),
      openSettingsTarget: vi.fn(),
      setAgentDirectoryView: vi.fn(),
      openProjectExtension: vi.fn(),
      allWorktrees: () => [{ id: 'workspace-a', path: '/project', repoId: 'repo-a' }]
    },
    instances,
    dialog: vi.fn<(props: ComponentProps<typeof AgentSessionManagedAgentDialog>) => void>()
  }
})

vi.mock('@/store', () => ({
  useAppStore: Object.assign(
    (selector: (state: typeof fixture.state) => unknown) => selector(fixture.state),
    { getState: () => fixture.state }
  )
}))
vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback
}))
vi.mock('../sessions/use-managed-agent-directory-registry', () => ({
  useManagedAgentDirectoryRegistry: () => ({
    managedInstances: fixture.instances,
    setManagedInstances: (instances: ManagedAgentInstance[]) => {
      fixture.instances = instances
    },
    registryLoading: false,
    registryError: null,
    reloadRegistry: vi.fn()
  })
}))
vi.mock('../sessions/AgentSessionManagedAgentDialog', () => ({
  AgentSessionManagedAgentDialog: (
    props: ComponentProps<typeof AgentSessionManagedAgentDialog>
  ) => {
    fixture.dialog(props)
    return <div>Existing Studio creation form</div>
  }
}))
vi.mock('../sessions/managed-agent-open', () => ({ openManagedAgent: vi.fn(async () => {}) }))
vi.mock('../sessions/managed-agent-worktree', () => ({
  createIndependentManagedAgentWorktree: vi.fn(async () => ({
    workspaceId: 'independent',
    workspacePath: '/independent'
  }))
}))

function agent(
  id: string,
  system: ManagedAgentInstance['system'],
  workspaceId = 'workspace-a'
): ManagedAgentInstance {
  return {
    id,
    system,
    workspaceId,
    workspacePath: '/project',
    displayName: id,
    createdAt: '2026-10-05T00:00:00.000Z',
    lastOpenedAt: null,
    tabId: null
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  fixture.state.activeWorktreeId = 'workspace-a'
  fixture.instances = [
    agent('copywriter', 'codex'),
    agent('designer', 'openclaw'),
    agent('other-project', 'claude', 'workspace-b'),
    agent('independent-editor', 'hermes', FLOATING_TERMINAL_WORKTREE_ID)
  ]
})
afterEach(cleanup)

function selection(): HTMLSelectElement {
  const element = screen.getByRole('combobox')
  if (!(element instanceof HTMLSelectElement)) {
    throw new Error('Agent selection is missing')
  }
  return element
}

describe('Workshop role Agent selection', () => {
  it('sends role management to the existing organization owner instead of a second creation dialog', () => {
    render(<WorkshopRoleAgents />)
    fireEvent.click(screen.getByRole('button', { name: '管理组织' }))
    expect(fixture.state.setAgentDirectoryView).toHaveBeenCalledExactlyOnceWith('graph')
    expect(fixture.state.openProjectExtension).toHaveBeenCalledExactlyOnceWith('agent-directory')
    expect(fixture.dialog).not.toHaveBeenCalled()
    expect(openManagedAgent).not.toHaveBeenCalled()
  })

  it('opens existing runtime settings without creating or launching a role', () => {
    render(<WorkshopRoleAgents />)
    fireEvent.click(screen.getByRole('button', { name: 'Accounts & authentication' }))
    expect(fixture.state.openSettingsTarget).toHaveBeenLastCalledWith({
      pane: 'accounts',
      repoId: null
    })
    expect(fixture.state.openSettingsPage).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Local Agent runtimes' }))
    expect(fixture.state.openSettingsTarget).toHaveBeenLastCalledWith({
      pane: 'agents',
      repoId: null
    })
    expect(fixture.state.openSettingsPage).toHaveBeenCalledTimes(2)
    expect(fixture.dialog).not.toHaveBeenCalled()
    expect(openManagedAgent).not.toHaveBeenCalled()
    expect(createIndependentManagedAgentWorktree).not.toHaveBeenCalled()
  })
  it('shows current-workspace Agents across systems and opens the selected stable identity', async () => {
    render(<WorkshopRoleAgents />)
    expect(screen.getByRole('option', { name: /copywriter/ })).not.toBeNull()
    expect(screen.getByRole('option', { name: /designer/ })).not.toBeNull()
    expect(screen.getByRole('option', { name: /independent-editor/ })).not.toBeNull()
    expect(screen.queryByRole('option', { name: /other-project/ })).toBeNull()
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'copywriter' } })
    fireEvent.click(screen.getByRole('button', { name: 'Open role chat' }))
    await waitFor(() => expect(openManagedAgent).toHaveBeenCalledWith(fixture.instances[0]))
  })

  it('invalidates a selection when the active workspace changes', () => {
    const view = render(<WorkshopRoleAgents />)
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'copywriter' } })
    fixture.state.activeWorktreeId = 'workspace-b'
    view.rerender(<WorkshopRoleAgents />)
    expect(selection().value).toBe('')
    expect(
      screen.getByRole('button', { name: 'Open role chat' }).getAttribute('disabled')
    ).not.toBeNull()
    expect(openManagedAgent).not.toHaveBeenCalled()
  })
})

it('prepares one connection check with the selected stable Agent and never sends it automatically', async () => {
  render(<WorkshopRoleAgents />)
  const test = screen.getByRole('button', { name: 'Prepare model connection test' })
  expect(test.hasAttribute('disabled')).toBe(true)
  fireEvent.change(selection(), { target: { value: 'copywriter' } })
  fireEvent.click(test)
  await waitFor(() =>
    expect(stageWorkshopSkillTask).toHaveBeenCalledWith(
      fixture.instances[0],
      expect.stringContaining('Do not use tools')
    )
  )
  expect(fixture.dialog).not.toHaveBeenCalled()
})
