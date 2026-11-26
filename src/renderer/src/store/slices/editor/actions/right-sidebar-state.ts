import type { EditorGet, EditorSet } from '../types/editor-set-get'
import type { ActivityBarPosition } from '../types/open-file'
import {
  isAgentChatSurface,
  type ActiveRightSidebarTab,
  type RightSidebarExplorerView
} from '../../../../../../shared/ui-chrome-types'
import { defaultFileSearchState } from '../search/file-search-state'

/** What the chat side panel shows: the chat's browser pages, or one of its overview details. */
export type AgentChatPanelView = 'browser' | 'work' | 'files' | 'subagents' | 'tickets' | 'setup'

export const AGENT_CHAT_PANEL_DEFAULT_WIDTH = 640

/** The width the right panel uses on the current surface: a chat's side panel keeps its own. */
export function selectRightSidebarPanelWidth(state: {
  activeProjectExtension: string | null
  rightSidebarWidth: number
  agentChatPanelWidth: number
}): number {
  return isAgentChatSurface(state.activeProjectExtension)
    ? state.agentChatPanelWidth
    : state.rightSidebarWidth
}

export type RightSidebarState = {
  rightSidebarOpen: boolean
  rightSidebarWidth: number
  /** Widest the panel may be in the current layout; null when the shell sets no limit. Never persisted. */
  rightSidebarFitMaxWidth: number | null
  rightSidebarTab: ActiveRightSidebarTab
  rightSidebarExplorerView: RightSidebarExplorerView
  rightSidebarRouteRequestId: number
  rightSidebarTabByWorktree: Record<string, ActiveRightSidebarTab>
  rightSidebarExplorerViewByWorktree: Record<string, RightSidebarExplorerView>
  activityBarPosition: ActivityBarPosition
  /** The chat side panel's own width; a page needs far more room than the workspace sidebar. */
  agentChatPanelWidth: number
  agentChatPanelView: AgentChatPanelView
  /** The page the chat side panel shows; null follows the chat's newest page. Never persisted. */
  agentChatPanelBrowserTabId: string | null
  /** The side panel takes all the room the window allows. Never persisted. */
  agentChatPanelExpanded: boolean
  /** The overview card beside the chat is shown. */
  agentChatOverviewOpen: boolean
  toggleRightSidebar: () => void
  setRightSidebarOpen: (open: boolean) => void
  setRightSidebarFitMaxWidth: (width: number | null) => void
  setRightSidebarTab: (tab: ActiveRightSidebarTab) => void
  setRightSidebarExplorerView: (view: RightSidebarExplorerView) => void
  showRightSidebarFiles: () => void
  showRightSidebarSearch: (payload?: {
    query?: string | null
    includePattern?: string | null
  }) => void
  setActivityBarPosition: (position: ActivityBarPosition) => void
  /** Sets the width of whichever panel the current surface shows (see selectRightSidebarPanelWidth). */
  setRightSidebarPanelWidth: (width: number) => void
  setAgentChatPanelExpanded: (expanded: boolean) => void
  toggleAgentChatOverview: () => void
  /** Opens the chat side panel on a view, and on a page when the view is the browser. */
  showAgentChatPanel: (view: AgentChatPanelView, browserTabId?: string) => void
}

export function createRightSidebarState(set: EditorSet, _get: EditorGet): RightSidebarState {
  return {
    rightSidebarOpen: false,
    rightSidebarWidth: 280,
    rightSidebarFitMaxWidth: null,
    rightSidebarTab: 'explorer',
    rightSidebarExplorerView: 'files',
    rightSidebarRouteRequestId: 0,
    rightSidebarTabByWorktree: {},
    rightSidebarExplorerViewByWorktree: {},
    activityBarPosition: 'top',
    agentChatPanelWidth: AGENT_CHAT_PANEL_DEFAULT_WIDTH,
    agentChatPanelView: 'browser',
    agentChatPanelBrowserTabId: null,
    agentChatPanelExpanded: false,
    agentChatOverviewOpen: true,
    toggleRightSidebar: () => set((s) => ({ rightSidebarOpen: !s.rightSidebarOpen })),
    setRightSidebarOpen: (open) => set({ rightSidebarOpen: open }),
    setRightSidebarFitMaxWidth: (width) =>
      set((s) => (s.rightSidebarFitMaxWidth === width ? s : { rightSidebarFitMaxWidth: width })),
    setRightSidebarTab: (tab) =>
      set((s) => ({
        rightSidebarTab: tab,
        rightSidebarRouteRequestId: s.rightSidebarRouteRequestId + 1,
        ...(tab === 'explorer' ? { rightSidebarExplorerView: 'files' as const } : {})
      })),
    setRightSidebarExplorerView: (view) =>
      set((s) => ({
        rightSidebarExplorerView: view,
        rightSidebarRouteRequestId: s.rightSidebarRouteRequestId + 1,
        ...(s.activeWorktreeId
          ? {
              rightSidebarExplorerViewByWorktree: {
                ...s.rightSidebarExplorerViewByWorktree,
                [s.activeWorktreeId]: view
              }
            }
          : {})
      })),
    showRightSidebarFiles: () =>
      set((s) => ({
        rightSidebarOpen: true,
        rightSidebarTab: 'explorer',
        rightSidebarExplorerView: 'files',
        rightSidebarRouteRequestId: s.rightSidebarRouteRequestId + 1,
        ...(s.activeWorktreeId
          ? {
              rightSidebarExplorerViewByWorktree: {
                ...s.rightSidebarExplorerViewByWorktree,
                [s.activeWorktreeId]: 'files'
              }
            }
          : {})
      })),
    showRightSidebarSearch: (payload) =>
      set((s) => {
        const next = {
          rightSidebarOpen: true,
          rightSidebarTab: 'explorer' as const,
          rightSidebarExplorerView: 'search' as const,
          rightSidebarRouteRequestId: s.rightSidebarRouteRequestId + 1,
          ...(s.activeWorktreeId
            ? {
                rightSidebarExplorerViewByWorktree: {
                  ...s.rightSidebarExplorerViewByWorktree,
                  [s.activeWorktreeId]: 'search' as const
                }
              }
            : {})
        }
        if (!s.activeWorktreeId) {
          return next
        }

        const query = payload?.query?.trim() ? payload.query : null
        const includePattern = payload?.includePattern?.trim() ? payload.includePattern : null
        const current = s.fileSearchStateByWorktree[s.activeWorktreeId] || defaultFileSearchState()
        const shouldSeed = Boolean(query || (includePattern && current.query.trim()))
        const shouldFocus = !shouldSeed
        const nextSearchState = {
          ...current,
          ...(query ? { query } : {}),
          ...(includePattern ? { includePattern } : {}),
          ...(shouldSeed
            ? {
                results: null,
                resultOwner: null,
                loading: false,
                collapsedFiles: new Set<string>(),
                seedRequestId: (current.seedRequestId ?? 0) + 1
              }
            : {}),
          ...(shouldFocus ? { focusRequestId: (current.focusRequestId ?? 0) + 1 } : {})
        }

        return {
          ...next,
          fileSearchStateByWorktree: {
            ...s.fileSearchStateByWorktree,
            [s.activeWorktreeId]: nextSearchState
          }
        }
      }),
    setActivityBarPosition: (position) => set({ activityBarPosition: position }),
    setRightSidebarPanelWidth: (width) =>
      set((s) =>
        isAgentChatSurface(s.activeProjectExtension)
          ? { agentChatPanelWidth: width }
          : { rightSidebarWidth: width }
      ),
    setAgentChatPanelExpanded: (expanded) => set({ agentChatPanelExpanded: expanded }),
    toggleAgentChatOverview: () =>
      set((s) => ({ agentChatOverviewOpen: !s.agentChatOverviewOpen })),
    showAgentChatPanel: (view, browserTabId) =>
      set((s) => ({
        rightSidebarOpen: true,
        agentChatPanelView: view,
        ...(browserTabId !== undefined ? { agentChatPanelBrowserTabId: browserTabId } : {}),
        // Why: a detail view is a narrow list; only a page should keep the panel full-size.
        agentChatPanelExpanded: view === 'browser' ? s.agentChatPanelExpanded : false
      }))
  }
}
