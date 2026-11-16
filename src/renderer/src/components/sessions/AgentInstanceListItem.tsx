import { Loader2, MessageSquare } from 'lucide-react'
import type { JSX } from 'react'
import { cn } from '@/lib/utils'
import { translate } from '@/i18n/i18n'
import { PendingApprovalBadge } from '../native-chat/PendingApprovalBadge'
import { RoomAvatar } from '../rooms/RoomAvatar'
import { formatRoomRecency } from '../rooms/room-relative-time'
import { discoveredOpenClawAgentId, type AgentInstanceEntry } from './agent-instance-projection'

export function AgentInstanceListItem({
  entry,
  onOpen,
  selected = false,
  activity = null,
  awaitingApproval = false,
  working = false,
  completed = false
}: {
  entry: AgentInstanceEntry
  onOpen: (entry: AgentInstanceEntry) => void
  selected?: boolean
  activity?: 'running' | 'unread' | 'idle' | null
  /** A native request from this Agent waits for the user, wherever its conversation is open. */
  awaitingApproval?: boolean
  /** Work in flight anywhere for this Agent, from the shared activity snapshot. */
  working?: boolean
  /** Finished work the user has not opened since. */
  completed?: boolean
}): JSX.Element {
  const canOpen = entry.canOpen || Boolean(discoveredOpenClawAgentId(entry))
  const running = working || (activity === null ? entry.running : activity === 'running')
  const unread = activity === 'unread' && !selected
  const summary = agentInstanceSummary(entry)
  return (
    <button
      type="button"
      disabled={!canOpen}
      data-agent-instance={entry.id}
      data-selected={selected ? 'true' : 'false'}
      data-activity={running ? 'running' : unread ? 'unread' : 'idle'}
      data-awaiting-approval={awaitingApproval ? 'true' : undefined}
      aria-current={selected ? 'true' : undefined}
      aria-label={
        canOpen
          ? `${translate('agentStudio.agentInstance.open', 'Open Agent:')}${entry.title}`
          : entry.title
      }
      title={entry.title}
      // Why the Room list's row: the two collections are scanned the same way (who, what,
      // when), so they share avatar, one-line title, summary line and recency.
      className={cn(
        'flex w-full min-w-0 items-start gap-2.5 rounded-md px-2.5 py-2 text-left outline-none transition-colors',
        canOpen
          ? 'cursor-pointer hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring'
          : 'cursor-default opacity-60',
        selected && 'bg-sidebar-accent'
      )}
      onClick={() => onOpen(entry)}
    >
      <RoomAvatar
        id={entry.managed?.id ?? entry.id}
        name={entry.title}
        icon={MessageSquare}
        status={awaitingApproval ? 'permission' : running ? 'working' : undefined}
        className="mt-0.5"
      />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-1.5">
          <span data-agent-instance-name className="min-w-0 flex-1 truncate text-sm font-medium">
            {entry.title}
          </span>
          {entry.modifiedAt ? (
            <span className="shrink-0 text-[10px] text-muted-foreground">
              {formatRoomRecency(entry.modifiedAt)}
            </span>
          ) : null}
        </span>
        <span className="mt-0.5 flex items-center gap-1.5">
          <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
            {summary}
          </span>
          {awaitingApproval ? <PendingApprovalBadge /> : null}
          {running && !awaitingApproval ? (
            <Loader2
              data-agent-instance-running
              aria-label={translate('agentStudio.sessionList.agentRunning', '执行中')}
              className="size-3 shrink-0 animate-spin text-emerald-600 dark:text-emerald-400"
            />
          ) : null}
          {completed && !running && !awaitingApproval ? (
            <span
              data-agent-instance-completed
              className="shrink-0 rounded-full bg-emerald-500/15 px-1.5 text-[10px] text-emerald-700 dark:text-emerald-400"
            >
              {translate('agentStudio.sessionList.completed', '已完成')}
            </span>
          ) : null}
          {unread && !completed && !awaitingApproval ? (
            <span className="size-2 shrink-0 rounded-full bg-blue-500" />
          ) : null}
        </span>
      </span>
    </button>
  )
}

/** The second line: which system and model, never a guessed message preview. The folder
 *  is left out because an auto-named Agent already carries it in its title. */
export function agentInstanceSummary(entry: AgentInstanceEntry): string {
  // Studio's own session rows carry no model; the scanned history row of the same Agent does.
  const model =
    entry.historyEntry?.model ??
    entry.focusEntry?.model ??
    entry.sessions
      .filter((session) => session.model)
      .sort((a, b) => (b.modifiedAt ?? '').localeCompare(a.modifiedAt ?? ''))[0]?.model ??
    null
  return [entry.system, model].filter(Boolean).join(' · ')
}
