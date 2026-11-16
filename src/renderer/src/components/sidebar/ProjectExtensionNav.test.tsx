// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { ProjectExtensionNav } from './ProjectExtensionNav'

let originalApi: PropertyDescriptor | undefined
let savedState: ReturnType<typeof useAppStore.getState>

beforeEach(() => {
  savedState = useAppStore.getState()
  originalApi = Object.getOwnPropertyDescriptor(window, 'api')
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      studioDashboard: {
        onChanged: vi.fn(() => () => {}),
        onOpenEvent: vi.fn(() => () => {}),
        getSnapshot: vi.fn(async () => ({ alerts: [] }))
      }
    }
  })
  useAppStore.setState({
    activeProjectExtension: null,
    activeView: 'terminal',
    activeWorktreeId: 'worktree-1',
    agentDirectoryView: 'list',
    studioDashboardView: 'overview'
  })
})

afterEach(() => {
  cleanup()
  useAppStore.setState(savedState, true)
  if (originalApi) {
    Object.defineProperty(window, 'api', originalApi)
  } else {
    Reflect.deleteProperty(window, 'api')
  }
})

describe('ProjectExtensionNav', () => {
  it('groups navigation into five areas with settings outside the main list', () => {
    render(<ProjectExtensionNav />)
    expect(
      screen.getAllByRole('region').map((region) => region.getAttribute('aria-label'))
    ).toEqual(['Cockpit', 'Organization', 'Communication', 'Work', 'Business lines'])
    expect(screen.queryByRole('button', { name: '设置' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Subscriptions & quota' })).toBeNull()
  })

  it('opens knowledge and files under work and external Agents under organization', () => {
    render(<ProjectExtensionNav />)
    for (const label of ['Work', 'Organization']) {
      const section = screen.getByRole('button', { name: label })
      if (section.getAttribute('aria-expanded') === 'false') {
        fireEvent.click(section)
      }
    }
    fireEvent.click(screen.getByRole('button', { name: 'Knowledge' }))
    expect(useAppStore.getState().activeProjectExtension).toBe('studio-knowledge')
    fireEvent.click(screen.getByRole('button', { name: 'Files' }))
    expect(useAppStore.getState().activeProjectExtension).toBe('studio-files')
    fireEvent.click(screen.getByRole('button', { name: 'External agents' }))
    expect(useAppStore.getState().activeProjectExtension).toBe('studio-external-agents')
  })

  it('opens Rooms as a sibling project extension without changing the native route', () => {
    render(<ProjectExtensionNav />)
    for (const label of ['Cockpit', 'Organization', 'Communication']) {
      fireEvent.click(screen.getByRole('button', { name: label }))
    }

    expect(screen.queryByRole('button', { name: /Super factory/i })).toBeNull()
    expect(screen.getByRole('button', { name: 'Sessions' })).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Group chats' }))

    expect(useAppStore.getState().activeView).toBe('terminal')
    expect(useAppStore.getState().activeProjectExtension).toBe('rooms')
  })

  it('keeps project extensions discoverable without an active project workspace', () => {
    useAppStore.setState({ activeWorktreeId: null })

    render(<ProjectExtensionNav />)
    for (const label of ['Cockpit', 'Organization', 'Communication']) {
      fireEvent.click(screen.getByRole('button', { name: label }))
    }

    expect(screen.getByRole('button', { name: 'Sessions' })).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Group chats' })).not.toBeNull()
  })

  it('keeps chats, Rooms and directory as distinct ordered areas without changing execution identity', () => {
    useAppStore.setState({ agentChatTabId: 'native-chat', activeTabId: 'native-chat' })
    render(<ProjectExtensionNav />)
    for (const label of ['Cockpit', 'Organization', 'Communication']) {
      fireEvent.click(screen.getByRole('button', { name: label }))
    }
    const communication = screen.getByRole('region', { name: 'Communication' })
    expect(
      Array.from(communication.querySelectorAll('button')).map((entry) => entry.textContent)
    ).toEqual(['Communication', 'Sessions', 'Group chats', 'Discussions'])
    fireEvent.click(screen.getByRole('button', { name: 'Organization structure' }))
    expect(useAppStore.getState().activeProjectExtension).toBe('agent-directory')
    expect(useAppStore.getState().agentDirectoryView).toBe('graph')
    expect(useAppStore.getState().activeTabId).toBe('native-chat')
    expect(useAppStore.getState().agentChatTabId).toBe('native-chat')
    expect(useAppStore.getState().activeWorktreeId).toBe('worktree-1')
    expect(useAppStore.getState().activeView).toBe('terminal')
  })

  it('expands chat systems in navigation and selects one without changing execution identity', () => {
    useAppStore.setState({
      agentChatSystem: 'claude',
      agentChatTabId: 'native-chat',
      activeTabId: 'native-chat'
    })
    render(<ProjectExtensionNav />)
    for (const label of ['Cockpit', 'Organization', 'Communication']) {
      fireEvent.click(screen.getByRole('button', { name: label }))
    }
    const chats = screen.getByRole('button', { name: 'Sessions' })
    fireEvent.click(chats)

    expect(useAppStore.getState().activeProjectExtension).toBe('agent-chats')
    expect(chats.getAttribute('aria-expanded')).toBe('true')
    const systems = ['Claude', 'Hermes', 'OpenClaw', 'Codex', 'Grok', 'WorkBuddy']
    for (const system of systems) {
      expect(screen.getByRole('button', { name: system })).not.toBeNull()
    }
    fireEvent.click(screen.getByRole('button', { name: 'WorkBuddy' }))
    expect(useAppStore.getState().agentChatSystem).toBe('workbuddy')
    expect(useAppStore.getState().activeTabId).toBe('native-chat')
    expect(useAppStore.getState().agentChatTabId).toBeNull()
    expect(useAppStore.getState().activeWorktreeId).toBe('worktree-1')
    fireEvent.click(chats)
    expect(chats.getAttribute('aria-expanded')).toBe('false')
    for (const system of systems) {
      expect(screen.queryByRole('button', { name: system })).toBeNull()
    }
  })
})
