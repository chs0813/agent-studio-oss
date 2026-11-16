// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import {
  emptyDirectoryGovernance,
  type ManagedAgentDirectorySnapshot
} from '../../../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import type { OrganizationAgent } from './managed-agent-organization-projection'
import { ProjectExtensionNav } from '../sidebar/ProjectExtensionNav'
import { ManagedAgentDirectoryPage } from './ManagedAgentDirectoryPage'
import { ManagedAgentDirectoryProvider } from './managed-agent-directory-context'
import { useManagedAgentDirectoryRegistry } from './use-managed-agent-directory-registry'

vi.mock('./use-managed-agent-directory-registry', () => ({
  useManagedAgentDirectoryRegistry: vi.fn()
}))
vi.mock('@/components/sidebar/useWorktreeAgentRows', () => ({ useWorktreeAgentRows: () => [] }))
vi.mock('./ManagedAgentOrganizationGraph', () => ({
  ManagedAgentOrganizationGraph: ({
    agents,
    onSelect
  }: {
    agents: OrganizationAgent[]
    onSelect: (id: string) => void
  }) => (
    <div data-testid="read-only-graph">
      {agents.map((agent) => (
        <button key={agent.instance.id} onClick={() => onSelect(agent.instance.id)}>
          Graph {agent.instance.displayName}
        </button>
      ))}
    </div>
  )
}))
vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback
}))
const agents: ManagedAgentInstance[] = ['a', 'b'].map((id) => ({
  id,
  displayName: id === 'a' ? 'Lin' : 'Xia',
  system: 'codex',
  workspaceId: 'execution-only',
  workspacePath: null,
  createdAt: '2026-10-03T00:00:00Z',
  lastOpenedAt: null,
  tabId: null
}))
const getDirectory = vi.fn()
const saveProfile = vi.fn()
const reloadRegistry = vi.fn()
let current: ManagedAgentDirectorySnapshot
beforeEach(() => {
  useAppStore.setState({
    agentDirectoryView: 'list',
    activeProjectExtension: 'agent-directory',
    activeView: 'terminal'
  })
  current = {
    ...emptyDirectoryGovernance(),
    projects: [{ id: 'p1', displayName: 'Project A' }],
    profiles: [
      {
        agentId: 'a',
        revision: 1,
        assignments: [
          { projectId: 'p1', roleIds: ['studio-role-executor'], responsibilities: 'Implement' }
        ]
      }
    ]
  }
  getDirectory.mockImplementation(async () => current)
  saveProfile.mockImplementation(async (value) => {
    current = {
      ...current,
      revision: current.revision + 1,
      profiles: [
        {
          agentId: value.agentId,
          revision: value.expectedRevision + 1,
          assignments: value.assignments
        }
      ]
    }
    return current
  })
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      managedAgents: { getDirectory, saveProfile },
      studioDashboard: {
        onChanged: () => () => {},
        onOpenEvent: () => () => {},
        getSnapshot: async () => ({ alerts: [] })
      }
    }
  })
  vi.mocked(useManagedAgentDirectoryRegistry).mockReturnValue({
    managedInstances: agents,
    setManagedInstances: vi.fn(),
    registryError: null,
    registryLoading: false,
    reloadRegistry
  })
})
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

/**
 * Both surfaces under the provider the shell mounts above them.
 *
 * Why a helper rather than a wrapper at each call site: the member list is the collection column and
 * the graph is the workspace column, and the search, filter and selection they share now come from
 * the shell's provider rather than from the page.
 */
function renderDirectory(): ReturnType<typeof render> {
  return render(
    <ManagedAgentDirectoryProvider enabled>
      <ProjectExtensionNav />
      <ManagedAgentDirectoryPage />
    </ManagedAgentDirectoryProvider>
  )
}

describe('organization views share the same directory and profile', () => {
  it('filters both list and graph by project and keeps old Agents explicitly unassigned', async () => {
    renderDirectory()
    const filter = await screen.findByLabelText('Filter by business project')
    await waitFor(() => expect(filter.hasAttribute('disabled')).toBe(false))
    fireEvent.change(filter, { target: { value: 'project:p1' } })
    expect(screen.getByRole('button', { name: 'Lin Codex' })).not.toBeNull()
    expect(screen.queryByRole('button', { name: 'Xia Codex' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '组织架构' }))
    expect(screen.getByRole('button', { name: 'Graph Lin' })).not.toBeNull()
    expect(screen.queryByRole('button', { name: 'Graph Xia' })).toBeNull()
    fireEvent.change(filter, { target: { value: 'unassigned' } })
    expect(screen.getByRole('button', { name: 'Graph Xia' })).not.toBeNull()
    expect(screen.queryByRole('button', { name: 'Graph Lin' })).toBeNull()
  })

  it('keeps the same editable Agent identity and unsaved draft through view and filter switches', async () => {
    renderDirectory()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '组织架构' }).hasAttribute('disabled')).toBe(false)
    )
    fireEvent.click(screen.getByRole('button', { name: 'Lin Codex' }))
    const duties = await screen.findByLabelText('Additional responsibilities')
    fireEvent.change(duties, { target: { value: 'keep this draft' } })
    fireEvent.change(screen.getByLabelText('Filter by business project'), {
      target: { value: 'project:p1' }
    })
    fireEvent.click(screen.getByRole('button', { name: '组织架构' }))
    fireEvent.click(screen.getByRole('button', { name: 'Graph Lin' }))
    expect(screen.getByLabelText('Additional responsibilities')).toBe(duties)
    expect(duties).toHaveProperty('value', 'keep this draft')
    fireEvent.change(screen.getByLabelText('Filter by business project'), {
      target: { value: 'unassigned' }
    })
    expect(screen.getByText(/outside the current filter/)).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '通讯录' }))
    expect(screen.getByLabelText('Additional responsibilities')).toBe(duties)
    expect(saveProfile).not.toHaveBeenCalled()
  })

  it('refreshes membership/search projection after an acknowledged profile save', async () => {
    renderDirectory()
    fireEvent.click(screen.getByRole('button', { name: 'Lin Codex' }))
    const duties = await screen.findByLabelText('Additional responsibilities')
    fireEvent.change(duties, { target: { value: 'unique saved duty' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }))
    await waitFor(() =>
      expect(saveProfile).toHaveBeenCalledExactlyOnceWith({
        agentId: 'a',
        expectedRevision: 1,
        assignments: [
          {
            projectId: 'p1',
            roleIds: ['studio-role-executor'],
            responsibilities: 'unique saved duty'
          }
        ]
      })
    )
    fireEvent.change(screen.getByLabelText('Search name or system'), {
      target: { value: 'unique saved duty' }
    })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Lin Codex' })).not.toBeNull())
    expect(screen.queryByRole('button', { name: 'Xia Codex' })).toBeNull()
  })

  it('does not claim unassigned or enable a graph when the directory read fails', async () => {
    getDirectory.mockRejectedValueOnce(new Error('read_failed'))
    renderDirectory()
    await screen.findByText('Project membership is unavailable. Refresh to retry.')
    expect(screen.getByRole('button', { name: '组织架构' }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByLabelText('Filter by business project').hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Refresh directory' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '组织架构' }).hasAttribute('disabled')).toBe(false)
    )
    expect(reloadRegistry).toHaveBeenCalledOnce()
  })
})
