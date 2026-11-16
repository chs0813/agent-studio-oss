import { useAppStore } from '@/store'
import { Button } from '@/components/ui/button'
import { agentChatSidebarCopy as copy } from '@/i18n/agent-chat-sidebar-copy'
import { joinPath } from '@/lib/path'
import { openDetectedFilePath } from '@/components/terminal-pane/terminal-file-open-routing'
import { resolveNativeChatFileLinkContext } from '../native-chat/native-chat-file-link'
import type { TerminalTab } from '../../../../shared/terminal-tab-types'
import type { AgentChatChange } from '../../../../shared/agent-chat-changes'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import { TOGGLE_FLOATING_TERMINAL_EVENT } from '@/lib/floating-terminal'
import { isFloatingWorkspacePanelVisible } from '@/lib/floating-workspace-terminal-actions'

const EMPTY_BROWSERS: never[] = []

async function revealFloatingPanel(): Promise<void> {
  const state = useAppStore.getState()
  // Same as other explicit navigation into the panel: the click enables and reveals it.
  if (state.settings?.floatingTerminalEnabled !== true) {
    await state.updateSettings({ floatingTerminalEnabled: true })
  }
  requestAnimationFrame(() => {
    if (!isFloatingWorkspacePanelVisible()) {
      window.dispatchEvent(new CustomEvent(TOGGLE_FLOATING_TERMINAL_EVENT))
    }
  })
}

function isAbsolutePath(path: string): boolean {
  return path.startsWith('/') || /^[A-Za-z]:[\\/]/u.test(path)
}

function fileName(path: string): string {
  return path.split(/[\\/]/u).at(-1) || path
}

/** Leave the chat surface for the chat's own workspace, where editor and browser panes live. */
function revealWorkspace(tab: TerminalTab): void {
  const state = useAppStore.getState()
  if (tab.worktreeId === FLOATING_TERMINAL_WORKTREE_ID) {
    // A chat outside every workspace keeps its pages in the floating panel.
    void revealFloatingPanel()
    return
  }
  if (state.activeWorktreeId !== tab.worktreeId) {
    state.setActiveWorktree(tab.worktreeId)
  }
  state.openWorkspaceView()
}

/**
 * Open a changed file the way a file link in the chat opens: same workspace routing, and
 * files outside the workspace (scratch scripts, other projects) open as external files.
 */
function openChange(tab: TerminalTab, change: AgentChatChange): void {
  const context = resolveNativeChatFileLinkContext(useAppStore.getState(), tab.id)
  const root = tab.startupCwd || context?.worktreePath
  const filePath = isAbsolutePath(change.path) || !root ? change.path : joinPath(root, change.path)
  openDetectedFilePath(filePath, null, null, {
    worktreeId: context?.worktreeId ?? tab.worktreeId,
    worktreePath: context?.worktreePath ?? root ?? '',
    runtimeEnvironmentId: context?.runtimeEnvironmentId ?? null
  })
}

/** The latest plan the Agent wrote (TodoWrite, update_plan, ACP plan). */
export function AgentChatProgress({ tabId }: { tabId: string }): React.JSX.Element | null {
  const tasks = useAppStore((state) =>
    state.agentChatWork?.tabId === tabId ? state.agentChatWork.tasks : null
  )
  const total = tasks?.tasks.length ?? 0
  const done = tasks?.tasks.filter((task) => task.status === 'completed').length ?? 0
  return (
    <section className="space-y-2" data-agent-chat-progress>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-medium text-muted-foreground">{copy('progress')}</h3>
        {total > 0 ? (
          <span className="text-xs text-muted-foreground">
            {copy('progressStep')
              .replace('{{done}}', String(done))
              .replace('{{total}}', String(total))}
          </span>
        ) : null}
      </div>
      {!tasks || total === 0 ? (
        <p className="text-muted-foreground">{copy('noProgress')}</p>
      ) : (
        <ol className="space-y-1">
          {tasks.tasks.map((task, index) => (
            <li
              key={`${index}:${task.content}`}
              className="flex items-start gap-2"
              data-agent-chat-task={task.status}
            >
              <span
                aria-hidden
                className={`mt-1.5 size-2 shrink-0 rounded-full ${
                  task.status === 'in_progress'
                    ? 'animate-pulse bg-foreground'
                    : task.status === 'completed'
                      ? 'bg-muted-foreground'
                      : 'border border-muted-foreground'
                }`}
              />
              <span
                className={`min-w-0 break-words ${
                  task.status === 'completed' ? 'text-muted-foreground line-through' : ''
                }`}
              >
                {task.status === 'in_progress' && task.activeForm ? task.activeForm : task.content}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

/** Files the Agent changed in this conversation, with summed line counts. */
export function AgentChatChanges({ tab }: { tab: TerminalTab }): React.JSX.Element {
  const changes = useAppStore((state) =>
    state.agentChatWork?.tabId === tab.id ? state.agentChatWork.changes : null
  )
  return (
    <section className="space-y-2" data-agent-chat-changes>
      <h3 className="text-xs font-medium text-muted-foreground">
        {copy('changes')}
        {changes?.length ? ` · ${changes.length}` : ''}
      </h3>
      {!changes?.length ? (
        <p className="text-muted-foreground">{copy('noChanges')}</p>
      ) : (
        <ul className="space-y-1">
          {changes.map((change) => (
            <li key={change.path}>
              <button
                type="button"
                className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-accent"
                title={change.path}
                onClick={() => openChange(tab, change)}
              >
                <span className="min-w-0 flex-1 truncate">{fileName(change.path)}</span>
                <span className="shrink-0 font-mono text-xs text-muted-foreground">
                  +{change.added} −{change.removed}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** Built-in browser tabs of the chat's workspace: the pages this Agent drives. */
export function AgentChatBrowser({ tab }: { tab: TerminalTab }): React.JSX.Element {
  const browsers = useAppStore(
    (state) => state.browserTabsByWorktree[tab.worktreeId] ?? EMPTY_BROWSERS
  )
  const setActiveBrowserTab = useAppStore((state) => state.setActiveBrowserTab)
  return (
    <section className="space-y-2" data-agent-chat-browser>
      <h3 className="text-xs font-medium text-muted-foreground">{copy('browser')}</h3>
      {browsers.length === 0 ? (
        <p className="text-muted-foreground">{copy('noBrowser')}</p>
      ) : (
        browsers.map((browser) => (
          <div
            key={browser.id}
            className="flex items-center gap-2 rounded-md border border-border px-3 py-2"
          >
            <span
              aria-hidden
              className={`size-2 shrink-0 rounded-full ${
                browser.loading ? 'animate-pulse bg-foreground' : 'bg-muted-foreground'
              }`}
            />
            <div className="min-w-0 flex-1">
              <p className="truncate" title={browser.title}>
                {browser.title || browser.label || browser.url}
              </p>
              <p className="truncate text-xs text-muted-foreground" title={browser.url}>
                {browser.url}
              </p>
            </div>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                revealWorkspace(tab)
                setActiveBrowserTab(browser.id)
              }}
            >
              {copy('showBrowser')}
            </Button>
          </div>
        ))
      )}
    </section>
  )
}
