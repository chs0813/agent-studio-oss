import { useEffect, useRef } from 'react'
import { Check, ChevronRight, Circle, CircleDot, ListChecks } from 'lucide-react'
import { useAppStore } from '@/store'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { agentChatSidebarCopy as copy } from '@/i18n/agent-chat-sidebar-copy'
import type { TerminalTab } from '../../../../shared/terminal-tab-types'
import type { AgentChatWorkItem } from '../../../../shared/agent-chat-work'
import type { NativeChatTask } from '../../../../shared/native-chat-task-list'
import type { AgentChatPanelView } from '@/store/slices/editor/actions/right-sidebar-state'
import { selectAgentChatContextTab } from './agent-chat-context-tab'
import { useAgentChatBrowsers } from './AgentChatBrowser'

const MAX_ROWS = 5

/**
 * Brings the side panel up on a page the agent opens while the reader watches its chat, the way
 * AGY and Codex surface their browser. Pages already there when the chat is opened stay quiet.
 */
export function useAgentChatBrowserAutoOpen(tab: TerminalTab | null): void {
  const browsers = useAgentChatBrowsers(tab)
  const seen = useRef<{ tabId: string | null; ids: Set<string> }>({ tabId: null, ids: new Set() })
  useEffect(() => {
    const tabId = tab?.id ?? null
    const ids = new Set(browsers.map((browser) => browser.id))
    const previous = seen.current
    seen.current = { tabId, ids }
    if (previous.tabId !== tabId) {
      return
    }
    const opened = browsers.findLast((browser) => !previous.ids.has(browser.id))
    if (opened) {
      useAppStore.getState().showAgentChatPanel('browser', opened.id)
    }
  }, [tab?.id, browsers])
}

/** The header button that shows or hides the overview card; it carries the plan's progress. */
export function AgentChatOverviewToggle({ tab }: { tab: TerminalTab }): React.JSX.Element {
  const open = useAppStore((state) => state.agentChatOverviewOpen)
  const toggle = useAppStore((state) => state.toggleAgentChatOverview)
  const work = useAppStore((state) =>
    state.agentChatWork?.tabId === tab.id ? state.agentChatWork : null
  )
  const steps = work?.tasks?.tasks ?? []
  const done = steps.filter((task) => task.status === 'completed').length
  const running = (work?.items ?? []).some((item) => item.state === 'running')
  return (
    <Button
      variant="ghost"
      size="xs"
      className={cn('shrink-0', open && 'bg-accent')}
      aria-label={copy('overview')}
      aria-pressed={open}
      data-agent-chat-overview-trigger
      onClick={toggle}
    >
      <ListChecks className="size-3.5" />
      {steps.length > 0 ? `${done}/${steps.length}` : null}
      {running ? (
        <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-foreground" />
      ) : null}
    </Button>
  )
}

function Section({
  title,
  summary,
  view,
  children
}: {
  title: string
  summary?: string
  view: AgentChatPanelView
  children: React.ReactNode
}): React.JSX.Element {
  const showAgentChatPanel = useAppStore((state) => state.showAgentChatPanel)
  return (
    <section className="border-b px-3 py-2.5 last:border-b-0" data-agent-chat-overview-item={view}>
      <button
        type="button"
        className="mb-1 flex w-full items-center gap-1 text-left text-xs text-muted-foreground hover:text-foreground"
        onClick={() => showAgentChatPanel(view)}
      >
        <span className="font-medium">{title}</span>
        {summary ? <span className="ml-1 truncate">{summary}</span> : null}
        <ChevronRight className="ml-auto size-3.5 shrink-0" />
      </button>
      <div className="space-y-0.5">{children}</div>
    </section>
  )
}

function Row({
  icon,
  label,
  detail,
  onClick
}: {
  icon: React.ReactNode
  label: string
  detail?: string
  onClick?: () => void
}): React.JSX.Element {
  const body = (
    <>
      <span className="flex size-4 shrink-0 items-center justify-center">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {detail ? <span className="shrink-0 text-xs text-muted-foreground">{detail}</span> : null}
    </>
  )
  return onClick ? (
    <button
      type="button"
      className="flex w-full items-center gap-2 rounded px-1 py-0.5 text-left text-sm hover:bg-accent"
      onClick={onClick}
    >
      {body}
    </button>
  ) : (
    <div className="flex items-center gap-2 px-1 py-0.5 text-sm">{body}</div>
  )
}

function stepIcon(task: NativeChatTask): React.ReactNode {
  if (task.status === 'completed') {
    return <Check className="size-3.5 text-muted-foreground" />
  }
  if (task.status === 'in_progress') {
    return <CircleDot className="size-3.5 text-foreground" />
  }
  return <Circle className="size-3 text-muted-foreground" />
}

function itemDot(item: AgentChatWorkItem): React.ReactNode {
  return (
    <span
      aria-hidden
      className={cn(
        'size-1.5 rounded-full',
        item.state === 'running' && 'animate-pulse bg-foreground',
        item.state === 'failed' && 'bg-destructive',
        (item.state === 'completed' || item.state === 'started') && 'bg-muted-foreground'
      )}
    />
  )
}

/** Steps worth showing: the one in progress and those around it, never more than MAX_ROWS. */
function visibleSteps(steps: NativeChatTask[]): NativeChatTask[] {
  if (steps.length <= MAX_ROWS) {
    return steps
  }
  const current = steps.findIndex((task) => task.status !== 'completed')
  const start = Math.max(
    0,
    Math.min((current === -1 ? steps.length : current) - 1, steps.length - MAX_ROWS)
  )
  return steps.slice(start, start + MAX_ROWS)
}

/**
 * The chat's overview, kept beside the conversation the way Codex keeps its summary card: what
 * the agent plans, has changed, runs in the background and has open in the browser, updated as
 * the turn goes. Only sections with something in them are shown, and nothing at all when the
 * chat has none, where it says so. The header's overview button hides or shows it.
 */
export function AgentChatOverviewCard(): React.JSX.Element | null {
  const tab = useAppStore(selectAgentChatContextTab)
  const open = useAppStore((state) => state.agentChatOverviewOpen)
  const work = useAppStore((state) =>
    tab && state.agentChatWork?.tabId === tab.id ? state.agentChatWork : null
  )
  const showAgentChatPanel = useAppStore((state) => state.showAgentChatPanel)
  const browsers = useAgentChatBrowsers(tab)
  if (!tab || !open) {
    return null
  }
  const steps = work?.tasks?.tasks ?? []
  const changes = work?.changes ?? []
  const items = work?.items ?? []
  if (steps.length === 0 && changes.length === 0 && items.length === 0 && browsers.length === 0) {
    // Why: an open overview that vanishes when the chat has nothing to list reads as a broken
    // button (Claude, AGY and OpenCode chats that only ran tools), so say why it is empty.
    return (
      <aside
        className="scrollbar-sleek w-72 shrink-0 overflow-y-auto p-3 pl-0"
        data-agent-chat-overview
        data-agent-chat-overview-empty
        aria-label={copy('overview')}
      >
        <div className="rounded-xl border bg-card px-3 py-2.5 text-xs text-muted-foreground shadow-xs">
          {copy('overviewEmpty')}
        </div>
      </aside>
    )
  }
  const done = steps.filter((task) => task.status === 'completed').length
  const running = items.filter((item) => item.state === 'running').length
  return (
    <aside
      className="scrollbar-sleek w-72 shrink-0 overflow-y-auto p-3 pl-0"
      data-agent-chat-overview
      aria-label={copy('overview')}
    >
      <div className="rounded-xl border bg-card shadow-xs">
        {steps.length > 0 ? (
          <Section title={copy('progress')} summary={`${done}/${steps.length}`} view="work">
            {visibleSteps(steps).map((task, index) => (
              <Row
                key={`${index}:${task.content}`}
                icon={stepIcon(task)}
                label={
                  task.status === 'in_progress' ? (task.activeForm ?? task.content) : task.content
                }
              />
            ))}
          </Section>
        ) : null}
        {changes.length > 0 ? (
          <Section
            title={copy('changes')}
            summary={copy('changedCount').replace('{{count}}', String(changes.length))}
            view="files"
          >
            {changes.slice(0, MAX_ROWS).map((change) => (
              <Row
                key={change.path}
                icon={<span className="size-1.5 rounded-full bg-muted-foreground" />}
                label={change.path.split(/[\\/]/).at(-1) ?? change.path}
                detail={`+${change.added} −${change.removed}`}
              />
            ))}
          </Section>
        ) : null}
        {items.length > 0 ? (
          <Section
            title={copy('subagents')}
            summary={
              running > 0 ? copy('runningCount').replace('{{count}}', String(running)) : undefined
            }
            view="subagents"
          >
            {items.slice(0, MAX_ROWS).map((item) => (
              <Row
                key={item.id}
                icon={itemDot(item)}
                label={item.title}
                detail={copy(item.state)}
              />
            ))}
          </Section>
        ) : null}
        {browsers.length > 0 ? (
          <Section title={copy('browser')} view="browser">
            {browsers.slice(-MAX_ROWS).map((browser) => (
              <Row
                key={browser.id}
                icon={<span className="size-1.5 rounded-full bg-muted-foreground" />}
                label={browser.title || browser.url}
                onClick={() => showAgentChatPanel('browser', browser.id)}
              />
            ))}
          </Section>
        ) : null}
      </div>
    </aside>
  )
}

// Why: an agent chat renders either in the terminal workbench (CLI tabs) or as a page (native
// sessions), and the hidden one collapses to zero size — so the live overview sits beside both.
export function AgentChatOverviewColumn({
  active,
  children
}: {
  active: boolean
  children: React.ReactNode
}): React.JSX.Element {
  if (!active) {
    return <>{children}</>
  }
  return (
    <div className="flex flex-1 min-w-0 min-h-0">
      <div className="flex flex-1 min-w-0 min-h-0 flex-col">{children}</div>
      <AgentChatOverviewCard />
    </div>
  )
}
