// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useAppStore } from '@/store'
import { ProjectsNavEntry } from './ProjectsNavEntry'

let savedState: ReturnType<typeof useAppStore.getState>

beforeEach(() => {
  savedState = useAppStore.getState()
})

afterEach(() => {
  cleanup()
  useAppStore.setState(savedState, true)
})

function renderEntry(): HTMLButtonElement {
  render(<ProjectsNavEntry />)
  return screen.getByRole('button', { name: 'Projects' })
}

describe('ProjectsNavEntry', () => {
  it('marks the entry current while the workspace surface is what is on screen', () => {
    useAppStore.setState({ activeView: 'terminal', activeProjectExtension: null })

    expect(renderEntry().getAttribute('aria-current')).toBe('page')
  })

  // Why: a project extension replaces the workspace surface, so the view id stays
  // 'terminal' even though the user is no longer looking at their workspaces. The
  // entry must not claim to be current there, or two navigation entries would both
  // read as selected.
  it('stops claiming to be current once a project extension owns the surface', () => {
    useAppStore.setState({ activeView: 'terminal', activeProjectExtension: 'rooms' })

    expect(renderEntry().getAttribute('aria-current')).toBeNull()
  })

  it('stops claiming to be current on the other top-level pages', () => {
    useAppStore.setState({ activeView: 'tasks', activeProjectExtension: null })

    expect(renderEntry().getAttribute('aria-current')).toBeNull()
  })

  // Why the dedicated action: setActiveView('terminal') deliberately preserves the
  // active project extension, so it cannot express "show the workspace itself" —
  // from a Room the entry would land back in the Room.
  it('returns to the workspace surface in one transition', () => {
    useAppStore.setState({ activeView: 'terminal', activeProjectExtension: 'rooms' })

    fireEvent.click(renderEntry())

    expect(useAppStore.getState().activeView).toBe('terminal')
    expect(useAppStore.getState().activeProjectExtension).toBeNull()
  })
})

describe('openWorkspaceView', () => {
  it('leaves other views for the workspace surface', () => {
    useAppStore.setState({ activeView: 'automations', activeProjectExtension: null })

    useAppStore.getState().openWorkspaceView()

    expect(useAppStore.getState().activeView).toBe('terminal')
    expect(useAppStore.getState().activeProjectExtension).toBeNull()
  })

  // Why: the entry is a navigation change, not a workspace reset. Losing the
  // selected workspace here would make returning to Projects feel like a reload.
  it('does not disturb the selected workspace or its tabs', () => {
    useAppStore.setState({
      activeView: 'terminal',
      activeProjectExtension: 'rooms',
      activeWorktreeId: 'worktree-1',
      agentChatTabId: 'chat-1'
    })

    useAppStore.getState().openWorkspaceView()

    expect(useAppStore.getState().activeWorktreeId).toBe('worktree-1')
    expect(useAppStore.getState().agentChatTabId).toBe('chat-1')
  })
})
