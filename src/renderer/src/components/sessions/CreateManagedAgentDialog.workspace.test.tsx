// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CreateManagedAgentDialog } from './CreateManagedAgentDialog'
import type {
  StudioAgentWorkspacePreviewRequest,
  StudioAgentWorkspacePreview
} from '../../../../shared/studio-agent-workspace'
import {
  emptyDirectoryGovernance,
  type ManagedAgentDirectorySnapshot
} from '../../../../shared/managed-agent-directory-types'

vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const workspaces = [
  { id: 'current', displayName: 'Current', path: '/current', repoId: 'repo-1' },
  { id: 'other', displayName: 'Other', path: '/other', repoId: 'repo-2' },
  { id: 'folder:notes', displayName: 'Notes', path: '/notes', repoId: null }
]

function setup(
  directory?: ManagedAgentDirectorySnapshot,
  presetPostId?: string,
  previewWorkspace?: (
    request: StudioAgentWorkspacePreviewRequest
  ) => Promise<StudioAgentWorkspacePreview | null>
) {
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      managedAgents: {
        list: vi.fn(async () => []),
        ...(directory ? { getDirectory: vi.fn(async () => directory) } : {}),
        ...(previewWorkspace ? { previewWorkspace } : {})
      }
    }
  })
  const onCreated = vi.fn()
  const onCreateIndependentWorktree = vi.fn(async () => ({
    workspaceId: 'new-tree',
    workspacePath: '/other/.worktrees/new'
  }))
  const props = {
    open: true,
    defaultSystem: 'workbuddy' as const,
    workspaceId: 'current',
    workspacePath: '/current',
    canCreateIndependentWorktree: true,
    workspaces,
    presetPostId,
    onCreated,
    onCreateIndependentWorktree,
    onOpenChange: vi.fn()
  }
  const view = render(<CreateManagedAgentDialog {...props} />)
  fireEvent.change(screen.getByLabelText('Agent name'), { target: { value: 'Editor' } })
  return { ...view, props, onCreated, onCreateIndependentWorktree }
}

function selectWorkspace(name: string) {
  fireEvent.click(screen.getByRole('combobox', { name: 'Default workspace' }))
  fireEvent.click(screen.getByText(name, { selector: '[cmdk-item] span' }))
}

describe('Agent default workspace selection', () => {
  it('shows the main-owned proposed directory without creating an Agent or worktree', async () => {
    const directory: ManagedAgentDirectorySnapshot = {
      ...emptyDirectoryGovernance(),
      projects: [],
      organizationUnits: [{ id: 'dev', name: 'Development', kind: 'department', parentId: null }],
      roles: [
        { id: 'engineer', name: 'Engineer', responsibilities: '', organizationUnitId: 'dev' }
      ],
      studioWorkspaceSystems: ['workbuddy']
    }
    const preview = vi.fn(
      async (
        request: StudioAgentWorkspacePreviewRequest
      ): Promise<StudioAgentWorkspacePreview> => ({
        workspacePath: `/planned/${request.agentId}`,
        kind: 'folder',
        hostId: 'local',
        revision: request.expectedRevision
      })
    )
    const { onCreated, onCreateIndependentWorktree } = setup(directory, 'engineer', preview)
    await waitFor(() => expect(preview).toHaveBeenCalledOnce())
    expect(preview.mock.calls[0]?.[0]).toMatchObject({
      mode: 'department',
      roleIds: ['engineer'],
      workspaceId: 'current'
    })
    expect(screen.getByText('预计工作目录（创建时重新核对）')).toBeTruthy()
    expect(onCreated).not.toHaveBeenCalled()
    expect(onCreateIndependentWorktree).not.toHaveBeenCalled()
  })

  it('ignores a late preview for the previous Agent name', async () => {
    const directory: ManagedAgentDirectorySnapshot = {
      ...emptyDirectoryGovernance(),
      projects: [],
      organizationUnits: [{ id: 'dev', name: 'Development', kind: 'department', parentId: null }],
      roles: [
        { id: 'engineer', name: 'Engineer', responsibilities: '', organizationUnitId: 'dev' }
      ],
      studioWorkspaceSystems: ['workbuddy']
    }
    const complete: ((preview: StudioAgentWorkspacePreview) => void)[] = []
    const preview = vi.fn(
      () => new Promise<StudioAgentWorkspacePreview>((accept) => complete.push(accept))
    )
    setup(directory, 'engineer', preview)
    await waitFor(() => expect(complete).toHaveLength(1))
    fireEvent.change(screen.getByLabelText('Agent name'), { target: { value: 'Renamed' } })
    await waitFor(() => expect(complete).toHaveLength(2))
    const target: StudioAgentWorkspacePreview = {
      workspacePath: '/new-name',
      kind: 'folder',
      hostId: 'local',
      revision: directory.revision
    }
    await act(async () => complete[1]?.(target))
    expect(screen.getByText('/new-name', { selector: 'code' })).toBeTruthy()
    await act(async () => complete[0]?.({ ...target, workspacePath: '/old-name' }))
    expect(screen.queryByText('/old-name', { selector: 'code' })).toBeNull()
    expect(screen.getByText('/new-name', { selector: 'code' })).toBeTruthy()
  })

  it('uses the main-owned permanent member worktree when the selected post has a department', async () => {
    const snapshot: ManagedAgentDirectorySnapshot = {
      ...emptyDirectoryGovernance(),
      projects: [],
      organizationUnits: [{ id: 'dev', name: 'Development', kind: 'department', parentId: null }],
      roles: [
        { id: 'engineer', name: 'Engineer', responsibilities: '', organizationUnitId: 'dev' }
      ],
      studioWorkspaceSystems: ['workbuddy']
    }
    const { onCreated, onCreateIndependentWorktree } = setup(snapshot, 'engineer')
    await screen.findByText('Use department default directory')
    fireEvent.click(screen.getByLabelText('Workspace mode'))
    fireEvent.click(
      screen.getByRole('option', { name: 'Create independent worktree (isolated code)' })
    )
    selectWorkspace('Other')
    fireEvent.click(screen.getByLabelText('Workspace mode'))
    fireEvent.click(
      screen.getByRole('option', { name: 'Create independent worktree (isolated code)' })
    )
    fireEvent.click(screen.getByRole('button', { name: 'Create Agent' }))
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce())
    expect(onCreateIndependentWorktree).not.toHaveBeenCalled()
    expect(onCreated.mock.calls[0][0]).toMatchObject({ workspaceId: 'other' })
    expect(onCreated.mock.calls[0][2]).toMatchObject({
      workspacePreparation: {
        kind: 'permanent-worktree',
        departmentId: 'dev',
        repoId: 'repo-2'
      }
    })
  })
  it('binds a new identity to a selected existing folder without creating a worktree', async () => {
    const { onCreated, onCreateIndependentWorktree } = setup()
    selectWorkspace('Notes')
    fireEvent.click(screen.getByRole('button', { name: 'Create Agent' }))
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce())
    expect(onCreated.mock.calls[0][0]).toMatchObject({
      system: 'workbuddy',
      workspaceId: 'folder:notes',
      workspacePath: '/notes'
    })
    expect(onCreateIndependentWorktree).not.toHaveBeenCalled()
  })

  it('creates an independent worktree from the chosen project rather than the active project', async () => {
    const { onCreateIndependentWorktree, onCreated } = setup()
    selectWorkspace('Other')
    fireEvent.click(screen.getByLabelText('Workspace mode'))
    fireEvent.click(
      screen.getByRole('option', { name: 'Create independent worktree (isolated code)' })
    )
    fireEvent.click(screen.getByRole('button', { name: 'Create Agent' }))
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce())
    expect(onCreateIndependentWorktree).toHaveBeenCalledWith({
      workspaceId: 'other',
      system: 'workbuddy',
      displayName: 'Editor'
    })
    expect(onCreated.mock.calls[0][0]).toMatchObject({ workspaceId: 'new-tree' })
  })

  it('keeps the dialog open if the selected workspace is removed before submission', async () => {
    const { rerender, props, onCreated } = setup()
    selectWorkspace('Notes')
    rerender(<CreateManagedAgentDialog {...props} workspaces={workspaces.slice(0, 2)} />)
    fireEvent.click(screen.getByRole('button', { name: 'Create Agent' }))
    const { toast } = await import('sonner')
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(onCreated).not.toHaveBeenCalled()
    expect(props.onOpenChange).not.toHaveBeenCalled()
  })
})
