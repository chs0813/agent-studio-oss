// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useAppStore } from '@/store'
import { RightSidebarPanelContent } from './right-sidebar-panel-content'

let saved: ReturnType<typeof useAppStore.getState>
beforeEach(() => {
  saved = useAppStore.getState()
})
afterEach(() => {
  cleanup()
  useAppStore.setState(saved, true)
})

describe('legacy sidebar session route', () => {
  it('redirects a saved vault route to the persistent collection instead of mounting a duplicate list', () => {
    useAppStore.setState({ activeProjectExtension: null, activeView: 'terminal' })
    render(<RightSidebarPanelContent effectiveTab="vault" rightSidebarOpen />)
    expect(document.querySelector('[data-unified-session-directory-link]')).not.toBeNull()
    expect(document.querySelector('[data-agent-session-pane]')).toBeNull()
    fireEvent.click(screen.getByRole('button'))
    expect(useAppStore.getState().activeProjectExtension).toBe('agent-chats')
  })
})
