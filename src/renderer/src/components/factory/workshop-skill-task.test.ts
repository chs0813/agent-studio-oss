import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { stageWorkshopSkillTask } from './workshop-skill-task'

const fixture = vi.hoisted(() => {
  const drafts: Record<string, { resolved?: boolean }> = {}
  const tabs: Record<
    string,
    { id: string; managedAgentId: string; launchAgent: string; viewMode: string }[]
  > = {
    workspace: [
      { id: 'role-tab', managedAgentId: 'editor', launchAgent: 'codex', viewMode: 'chat' }
    ]
  }
  return {
    state: {
      activeWorktreeId: 'workspace',
      activeTabId: 'role-tab',
      tabsByWorktree: tabs,
      nativeChatLaunchDraftByTabId: drafts,
      seedNativeChatLaunchDraft: vi.fn()
    },
    occupied: false,
    open: vi.fn(async () => {})
  }
})
vi.mock('@/store', () => ({ useAppStore: { getState: () => fixture.state } }))
vi.mock('../sessions/managed-agent-open', () => ({ openManagedAgent: fixture.open }))
vi.mock('../native-chat/native-chat-draft-cache', () => ({
  hasNativeChatDraftForTab: () => fixture.occupied
}))
function agent(system: ManagedAgentInstance['system'] = 'codex'): ManagedAgentInstance {
  return {
    id: 'editor',
    system,
    workspaceId: 'workspace',
    workspacePath: '/project',
    displayName: 'Editor',
    createdAt: '2026-10-05T00:00:00Z',
    lastOpenedAt: null,
    tabId: 'role-tab'
  }
}
beforeEach(() => {
  vi.clearAllMocks()
  fixture.occupied = false
  fixture.state.activeWorktreeId = 'workspace'
  fixture.state.activeTabId = 'role-tab'
  fixture.state.tabsByWorktree = {
    workspace: []
  }
  fixture.state.tabsByWorktree.workspace = [
    { id: 'role-tab', managedAgentId: 'editor', launchAgent: 'codex', viewMode: 'chat' }
  ]
  fixture.state.nativeChatLaunchDraftByTabId = {}
})
describe('Workshop skill task routing', () => {
  it.each(['claude', 'hermes', 'openclaw', 'codex', 'grok'] as const)(
    'uses the chosen %s identity and native draft',
    async (system) => {
      fixture.state.tabsByWorktree.workspace[0].launchAgent = system
      await stageWorkshopSkillTask(agent(system), 'original skill and input')
      expect(fixture.open).toHaveBeenCalledWith(agent(system))
      expect(fixture.state.seedNativeChatLaunchDraft).toHaveBeenCalledWith(
        expect.objectContaining({
          tabId: 'role-tab',
          agent: system,
          text: 'original skill and input'
        })
      )
    }
  )
  it('does not pick another Agent or OpenClaw when none was selected', async () => {
    await expect(stageWorkshopSkillTask(null, 'prompt')).rejects.toThrow('Select a role Agent')
    expect(fixture.open).not.toHaveBeenCalled()
  })
  it('preserves an occupied composer and pending launch draft', async () => {
    fixture.occupied = true
    await expect(stageWorkshopSkillTask(agent(), 'prompt')).rejects.toThrow('existing draft')
    fixture.occupied = false
    fixture.state.nativeChatLaunchDraftByTabId['role-tab'] = {}
    await expect(stageWorkshopSkillTask(agent(), 'prompt')).rejects.toThrow('existing draft')
    expect(fixture.state.seedNativeChatLaunchDraft).not.toHaveBeenCalled()
  })
  it('refuses a session bound to another role', async () => {
    fixture.state.tabsByWorktree.workspace[0].managedAgentId = 'other'
    await expect(stageWorkshopSkillTask(agent(), 'prompt')).rejects.toThrow('not ready')
    expect(fixture.state.seedNativeChatLaunchDraft).not.toHaveBeenCalled()
  })
  it('uses the native owner focused tab instead of a stale matching tab in another workspace', async () => {
    fixture.state.tabsByWorktree.workspace.unshift({
      id: 'stale-tab',
      managedAgentId: 'editor',
      launchAgent: 'codex',
      viewMode: 'chat'
    })
    fixture.state.tabsByWorktree.remote = [
      { id: 'selected-tab', managedAgentId: 'editor', launchAgent: 'codex', viewMode: 'chat' }
    ]
    fixture.open.mockImplementationOnce(async () => {
      fixture.state.activeWorktreeId = 'remote'
      fixture.state.activeTabId = 'selected-tab'
    })
    await stageWorkshopSkillTask(agent(), 'selected workspace continuation')
    expect(fixture.state.seedNativeChatLaunchDraft).toHaveBeenCalledWith(
      expect.objectContaining({ tabId: 'selected-tab' })
    )
  })
  it('does not seed an unrelated focused tab even when another tab matches the selected Agent', async () => {
    fixture.state.activeTabId = 'unrelated'
    await expect(stageWorkshopSkillTask(agent(), 'continuation')).rejects.toThrow('not ready')
    expect(fixture.state.seedNativeChatLaunchDraft).not.toHaveBeenCalled()
  })
})
