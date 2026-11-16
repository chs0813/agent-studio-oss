import { isAgentChatSurface } from '../../../../../shared/ui-chrome-types'
import type { UISlice, UISliceGet, UISliceSet } from './ui-slice-contract'

export function createUiProjectExtensionActions(
  set: UISliceSet,
  _get: UISliceGet
): Partial<UISlice> {
  return {
    activeProjectExtension: null,
    projectExtensionBeforePage: null,
    agentDirectoryView: 'list',
    studioDashboardView: 'overview',
    roomDirectoryMode: null,
    openRoomDirectory: (roomDirectoryMode) =>
      set({ roomDirectoryMode, activeProjectExtension: 'rooms', activeView: 'terminal' }),
    setStudioDashboardView: (studioDashboardView) => set({ studioDashboardView }),
    setAgentDirectoryView: (agentDirectoryView) => set({ agentDirectoryView }),
    agentChatSystem: 'claude',
    agentChatTabId: null,
    agentChatSession: null,
    agentChatWork: null,
    setAgentChatWork: (agentChatWork) => set({ agentChatWork }),
    setAgentChatSystem: (agentChatSystem) => {
      if (_get().agentChatSystem !== agentChatSystem) {
        set({ agentChatSystem, agentChatTabId: null, agentChatSession: null })
      }
    },
    // A chat is shown either in a terminal tab or on its own, never both.
    selectAgentChatTab: (agentChatTabId) => set({ agentChatTabId, agentChatSession: null }),
    setAgentChatSession: (agentChatSession) =>
      set(agentChatSession ? { agentChatSession, agentChatTabId: null } : { agentChatSession }),
    // Keep the execution host route while the business collection owns navigation.
    openProjectExtension: (view) =>
      set({
        activeProjectExtension: view,
        activeView: 'terminal',
        ...(view === 'rooms' ? { roomDirectoryMode: null } : {}),
        ...(view === 'agent-chats' ||
        (isAgentChatSurface(view) && _get().activeTabId !== _get().agentChatTabId)
          ? { agentChatTabId: null }
          : {})
      }),
    closeProjectExtension: () => set({ activeProjectExtension: null }),
    // Why not setActiveView('terminal'): that action deliberately preserves the
    // active project extension, so on its own it cannot express "show the workspace
    // itself" — from a Room it would land back in the Room. The navigation entry
    // needs both halves in one transition.
    openWorkspaceView: () => set({ activeView: 'terminal', activeProjectExtension: null })
  }
}
