import { describe, expect, it } from 'vitest'
import { openRemoteHostsSettings } from '@/components/status-bar/open-remote-hosts-settings'
import { createUIStore } from './ui-slice-test-harness'

type SettingsViewArgument = Parameters<
  ReturnType<ReturnType<typeof createUIStore>['getState']>['setActiveView']
>[0]
type SettingsCannotBePassed = 'settings' extends SettingsViewArgument ? never : true
const settingsCannotBePassedToSetActiveView: SettingsCannotBePassed = true
void settingsCannotBePassedToSetActiveView

type Origin = {
  page: string
  open: (store: ReturnType<typeof createUIStore>) => void
  restored: Record<string, unknown>
}

const origins: Origin[] = [
  {
    page: '会话',
    open: (store) => store.getState().openProjectExtension('agent-chats'),
    restored: { activeView: 'terminal', activeProjectExtension: 'agent-chats' }
  },
  {
    page: '组织',
    open: (store) => {
      store.getState().setAgentDirectoryView('list')
      store.getState().openProjectExtension('agent-directory')
    },
    restored: {
      activeView: 'terminal',
      activeProjectExtension: 'agent-directory',
      agentDirectoryView: 'list'
    }
  },
  {
    page: '群聊',
    open: (store) => store.getState().openRoomDirectory('group'),
    restored: {
      activeView: 'terminal',
      activeProjectExtension: 'rooms',
      roomDirectoryMode: 'group'
    }
  },
  {
    page: '驾驶舱',
    open: (store) => {
      store.getState().setStudioDashboardView('overview')
      store.getState().openProjectExtension('studio-dashboard')
    },
    restored: {
      activeView: 'terminal',
      activeProjectExtension: 'studio-dashboard',
      studioDashboardView: 'overview'
    }
  },
  {
    page: '任务',
    open: (store) => store.getState().openTaskPage(),
    restored: { activeView: 'tasks', activeProjectExtension: null }
  }
]

describe('Back to app returns to the page that opened Settings', () => {
  it.each(origins)('gear from $page returns there', ({ open, restored }) => {
    const store = createUIStore()
    open(store)
    store.getState().openSettingsPage()
    expect(store.getState().activeView).toBe('settings')
    expect(store.getState().settingsNavigationTarget).toBeNull()
    store.getState().closeSettingsPage()
    expect(store.getState()).toMatchObject(restored)
  })

  it.each(origins)(
    'status-bar SSH from $page opens Servers and returns there',
    ({ open, restored }) => {
      const store = createUIStore()
      open(store)
      openRemoteHostsSettings(store.getState())
      expect(store.getState().activeView).toBe('settings')
      expect(store.getState().settingsNavigationTarget).toEqual({ pane: 'servers', repoId: null })
      store.getState().closeSettingsPage()
      expect(store.getState()).toMatchObject(restored)
    }
  )
})
