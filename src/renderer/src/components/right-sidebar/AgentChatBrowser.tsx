import { useMemo } from 'react'
import { useAppStore } from '@/store'
import { cn } from '@/lib/utils'
import { agentChatSidebarCopy as copy } from '@/i18n/agent-chat-sidebar-copy'
import type { TerminalTab } from '../../../../shared/terminal-tab-types'
import type { BrowserTab } from '../../../../shared/browser-workspace-types'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import { BrowserPageHost } from '../browser-pane/page-layer/BrowserPageHost'
import { browserTabsForAgentSessionAnywhere } from './agent-chat-browser-tabs'
import { revealFloatingPanel } from './reveal-floating-panel'

const NO_BROWSERS: BrowserTab[] = []

/** The one host the chat side panel shows its page in. */
export const AGENT_CHAT_PANEL_HOST_ID = 'agent-chat-panel'

/** The pages this chat's agent opened, in whichever workspace it opened them. */
export function useAgentChatBrowsers(tab: TerminalTab | null): BrowserTab[] {
  const browsersByWorktree = useAppStore((state) => state.browserTabsByWorktree)
  const sessionId = tab?.initialProviderSession?.id
  return useMemo(
    () =>
      sessionId ? browserTabsForAgentSessionAnywhere(browsersByWorktree, sessionId) : NO_BROWSERS,
    [browsersByWorktree, sessionId]
  )
}

/** The page the side panel shows: the reader's pick, else the newest one the agent opened. */
export function useAgentChatPanelBrowser(browsers: BrowserTab[]): BrowserTab | null {
  const selectedId = useAppStore((state) => state.agentChatPanelBrowserTabId)
  return browsers.find((browser) => browser.id === selectedId) ?? browsers.at(-1) ?? null
}

/**
 * Hands the page from the side panel to its own workspace tab group (or the floating panel).
 * The page is never remounted: the side panel lets go of it and the group's host takes it.
 */
export function moveBrowserToWorkspace(browser: BrowserTab): void {
  const state = useAppStore.getState()
  const unifiedTab = (state.unifiedTabsByWorktree[browser.worktreeId] ?? []).find(
    (entry) => entry.contentType === 'browser' && entry.entityId === browser.id
  )
  if (unifiedTab) {
    state.activateTab(unifiedTab.id)
  }
  state.setActiveBrowserTab(browser.id)
  if (browser.worktreeId === FLOATING_TERMINAL_WORKTREE_ID) {
    // The chat stays on screen, so its side panel must close to give the page up.
    state.setRightSidebarOpen(false)
    void revealFloatingPanel()
    return
  }
  if (state.activeWorktreeId !== browser.worktreeId) {
    state.setActiveWorktree(browser.worktreeId)
  }
  state.openWorkspaceView()
}

function pageLabel(browser: BrowserTab): string {
  return browser.title || browser.label || browser.url
}

/** The browser view of the side panel: the chat's pages as tabs, and the live page itself. */
export function AgentChatBrowser({
  browsers,
  selected
}: {
  browsers: BrowserTab[]
  selected: BrowserTab | null
}): React.JSX.Element {
  const showAgentChatPanel = useAppStore((state) => state.showAgentChatPanel)
  if (browsers.length === 0) {
    return <p className="p-4 text-sm text-muted-foreground">{copy('noBrowser')}</p>
  }
  return (
    <section className="flex min-h-0 flex-1 flex-col" data-agent-chat-browser>
      {browsers.length > 1 ? (
        <div
          role="tablist"
          className="flex shrink-0 gap-1 overflow-x-auto border-b border-border px-2 py-1 scrollbar-sleek"
        >
          {browsers.map((browser) => (
            <button
              key={browser.id}
              type="button"
              role="tab"
              aria-selected={browser.id === selected?.id}
              title={browser.url}
              className={cn(
                'flex max-w-48 shrink-0 items-center gap-1.5 rounded px-2 py-0.5 text-xs hover:bg-accent',
                browser.id === selected?.id ? 'bg-accent' : 'text-muted-foreground'
              )}
              onClick={() => showAgentChatPanel('browser', browser.id)}
              data-agent-chat-browser-tab={browser.id}
            >
              <span
                aria-hidden
                className={cn(
                  'size-1.5 shrink-0 rounded-full',
                  browser.loadError
                    ? 'bg-destructive'
                    : browser.loading
                      ? 'animate-pulse bg-foreground'
                      : 'bg-muted-foreground'
                )}
              />
              <span className="min-w-0 truncate">{pageLabel(browser)}</span>
            </button>
          ))}
        </div>
      ) : null}
      {/* The page, with its full browser chrome, is aligned here from the app's page layer. */}
      <BrowserPageHost
        hostId={AGENT_CHAT_PANEL_HOST_ID}
        kind="chat-panel"
        browserTabId={selected?.id ?? null}
      />
    </section>
  )
}
