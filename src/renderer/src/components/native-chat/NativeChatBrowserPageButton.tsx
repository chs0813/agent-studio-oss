import { translate } from '@/i18n/i18n'
import { activateBrowserPagePaletteResult } from '@/lib/browser-page-palette-activation'
import { useAppStore } from '@/store'
import { findPage } from '@/store/slices/browser-page-records'
import { selectAgentChatContextTab } from '@/components/right-sidebar/agent-chat-context-tab'
import { useLastBrowserAgentPageId } from '@/components/browser-pane/agent-cursor/browser-agent-activity-state'
import { nativeChatToolRunCategory } from '../../../../shared/native-chat-tool-icon'
import type { NativeChatToolCallBlock } from '../../../../shared/native-chat-types'
import { namedOrcaBrowserPageId, newestAgentSessionBrowserPage } from './native-chat-browser-page'

/** Reveals the page a browser run used. Other runs render nothing. */
export function NativeChatBrowserRunPageButton({
  calls
}: {
  calls: readonly NativeChatToolCallBlock[]
}): React.JSX.Element | null {
  if (nativeChatToolRunCategory(calls) !== 'browser') {
    return null
  }
  return <BrowserPageButton calls={calls} />
}

function BrowserPageButton({
  calls
}: {
  calls: readonly NativeChatToolCallBlock[]
}): React.JSX.Element {
  const chat = useAppStore(selectAgentChatContextTab)
  const sessionId = chat?.initialProviderSession?.id ?? null
  const activityPageId = useLastBrowserAgentPageId(chat?.worktreeId ?? null, sessionId)
  return (
    <button
      type="button"
      className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-accent/20 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
      aria-label={translate('components.native-chat.tool.showBrowserPage', 'Show the browser page')}
      onClick={() => openBrowserRunPage(calls, sessionId, activityPageId)}
    >
      {translate('components.native-chat.tool.showBrowser', 'Show')}
    </button>
  )
}

function openBrowserRunPage(
  calls: readonly NativeChatToolCallBlock[],
  sessionId: string | null,
  activityPageId: string | null
): void {
  const state = useAppStore.getState()
  const named = namedOrcaBrowserPageId(calls)
  const newest = newestAgentSessionBrowserPage(
    Object.values(state.browserTabsByWorktree).flat(),
    sessionId
  )
  const page =
    (named ? findPage(state.browserPagesByWorkspace, named) : null) ??
    (activityPageId ? findPage(state.browserPagesByWorkspace, activityPageId) : null) ??
    (newest?.activePageId ? findPage(state.browserPagesByWorkspace, newest.activePageId) : null)
  if (!page) {
    return
  }
  activateBrowserPagePaletteResult({
    pageId: page.id,
    workspaceId: page.workspaceId,
    worktreeId: page.worktreeId
  })
}
