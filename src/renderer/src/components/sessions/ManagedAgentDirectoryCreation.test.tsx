// @vitest-environment happy-dom
import type { ComponentProps } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentSessionManagedAgentDialog } from './AgentSessionManagedAgentDialog'
import { ManagedAgentDirectoryCreation } from './ManagedAgentDirectoryCreation'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import { createIndependentManagedAgentWorktree } from './managed-agent-worktree'
import { openManagedAgent } from './managed-agent-open'

const fixture = vi.hoisted(() => {
  const state: {
    activeWorktreeId: string | null
    allWorktrees: () => { id: string; path: string; repoId: string }[]
  } = {
    activeWorktreeId: null,
    allWorktrees: () => [{ id: 'workspace-a', path: '/fixture/worktree', repoId: 'repo-a' }]
  }
  return {
    state,
    dialog: vi.fn<(props: ComponentProps<typeof AgentSessionManagedAgentDialog>) => void>()
  }
})
vi.mock('@/store', () => ({
  useAppStore: Object.assign(
    (selector: (state: typeof fixture.state) => unknown) => selector(fixture.state),
    { getState: () => fixture.state }
  )
}))
vi.mock('./AgentSessionManagedAgentDialog', () => ({
  AgentSessionManagedAgentDialog: (
    props: ComponentProps<typeof AgentSessionManagedAgentDialog>
  ) => {
    fixture.dialog(props)
    return <div>Existing create dialog</div>
  }
}))
vi.mock('./managed-agent-open', () => ({ openManagedAgent: vi.fn() }))
vi.mock('./managed-agent-worktree', () => ({ createIndependentManagedAgentWorktree: vi.fn() }))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  fixture.state.activeWorktreeId = null
})

describe('organization directory reuses the existing Agent creation flow', () => {
  it('opens the same dialog with floating workspace semantics without starting an Agent', () => {
    const onCreated = vi.fn(),
      onInstancesChanged = vi.fn()
    render(
      <ManagedAgentDirectoryCreation
        defaultSystem="codex"
        disabled={false}
        onCreated={onCreated}
        onInstancesChanged={onInstancesChanged}
      />
    )
    expect(fixture.dialog).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'New' }))
    const props = fixture.dialog.mock.calls.at(-1)?.[0]
    expect(props).toMatchObject({
      defaultSystem: 'codex',
      workspaceId: FLOATING_TERMINAL_WORKTREE_ID,
      workspacePath: null,
      canCreateIndependentWorktree: false,
      onCreated,
      onInstancesChanged
    })
    expect(props?.onOpenAgent).toBe(openManagedAgent)
    expect(openManagedAgent).not.toHaveBeenCalled()
  })

  it('delegates selected-worktree creation to the existing worktree owner', async () => {
    fixture.state.activeWorktreeId = 'workspace-a'
    render(
      <ManagedAgentDirectoryCreation
        defaultSystem="grok"
        disabled={false}
        onCreated={vi.fn()}
        onInstancesChanged={vi.fn()}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'New' }))
    const props = fixture.dialog.mock.calls.at(-1)?.[0]
    expect(props).toMatchObject({
      workspaceId: 'workspace-a',
      workspacePath: '/fixture/worktree',
      canCreateIndependentWorktree: true
    })
    await props?.onCreateIndependentWorktree?.({
      workspaceId: 'selected-workspace',
      system: 'grok',
      displayName: 'Workspace Agent'
    })
    expect(createIndependentManagedAgentWorktree).toHaveBeenCalledWith({
      workspaceId: 'selected-workspace',
      system: 'grok',
      displayName: 'Workspace Agent'
    })
  })

  it('cannot open another create form while organization edits are pending', () => {
    render(
      <ManagedAgentDirectoryCreation
        defaultSystem="codex"
        disabled
        onCreated={vi.fn()}
        onInstancesChanged={vi.fn()}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'New' }))
    expect(fixture.dialog).not.toHaveBeenCalled()
  })
})
