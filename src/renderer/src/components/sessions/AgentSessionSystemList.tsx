import { ShieldQuestion } from 'lucide-react'
import { cn } from '@/lib/utils'
import { translate } from '@/i18n/i18n'
import { usePendingApprovalTargets } from '../native-chat/use-pending-native-approvals'
import { identityHue } from '../rooms/room-identity-hue'
import type { RuntimeSystem } from './types'
import { AGENT_SESSION_SYSTEM_LABELS, AGENT_SESSION_SYSTEMS } from './agent-session-systems'
import type { AgentSessionSpacing } from './agent-session-directory-helpers'
import { useAgentSessionCompletions } from './agent-session-completions'

export function AgentSessionSystemList({
  open,
  selectedSystem,
  onSelectSystem,
  spacing
}: {
  open: boolean
  selectedSystem: RuntimeSystem
  onSelectSystem: (system: RuntimeSystem) => void
  spacing: AgentSessionSpacing
}): React.JSX.Element | null {
  const pending = usePendingApprovalTargets()
  const completions = useAgentSessionCompletions()
  if (!open) {
    return null
  }
  return (
    <nav data-agent-session-system-list className="pt-0.5">
      {/* Same left edge as the sibling entries (会话, 群聊), so the column reads as one list. */}
      <div className="flex flex-col" style={{ gap: spacing.level1 }}>
        {AGENT_SESSION_SYSTEMS.map((system) => {
          const selected = system === selectedSystem
          const running = completions.runningBySystem.get(system) ?? 0
          const completed = completions.finishedBySystem.get(system) ?? 0
          return (
            <button
              key={system}
              type="button"
              data-agent-session-system={system}
              aria-current={selected ? 'true' : undefined}
              onClick={() => onSelectSystem(system)}
              className={cn(
                'flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors',
                selected
                  ? 'bg-worktree-sidebar-accent font-medium text-worktree-sidebar-accent-foreground'
                  : 'text-worktree-sidebar-foreground/65 hover:bg-worktree-sidebar-foreground/8 hover:text-worktree-sidebar-foreground'
              )}
            >
              {/* Same colour rule as the Room avatars, so a system reads the same everywhere. */}
              <span
                aria-hidden
                className="flex size-4 shrink-0 items-center justify-center rounded text-[9px] font-semibold text-white"
                style={{ backgroundColor: `hsl(${identityHue(system)} 52% 45%)` }}
              >
                {AGENT_SESSION_SYSTEM_LABELS[system].slice(0, 1)}
              </span>
              <span className="truncate">{AGENT_SESSION_SYSTEM_LABELS[system]}</span>
              {running ? (
                <span
                  data-agent-session-system-running={running}
                  title={translate('agentStudio.sessionList.running', '{{count}} 个智能体执行中', {
                    count: running
                  })}
                  className="ml-auto size-1.5 shrink-0 animate-pulse rounded-full bg-emerald-500"
                />
              ) : null}
              {completed ? (
                <span
                  data-agent-session-system-completed={completed}
                  title={translate(
                    'agentStudio.sessionList.finishedUnseen',
                    '{{count}} 个智能体已完成，尚未查看',
                    { count: completed }
                  )}
                  className={cn(
                    'min-w-4 shrink-0 rounded-full bg-emerald-500/15 px-1 text-center text-[10px] tabular-nums text-emerald-700 dark:text-emerald-400',
                    !running && 'ml-auto'
                  )}
                >
                  {completed}
                </span>
              ) : null}
              {pending.countBySystem.get(system) ? (
                // Why an icon alone: the column is narrow and a count would truncate the name.
                <ShieldQuestion
                  data-agent-session-system-approvals={pending.countBySystem.get(system)}
                  aria-label={translate('nativeApprovals.awaiting', 'Awaiting approval')}
                  className={cn(
                    'size-3 shrink-0 text-amber-600 dark:text-amber-400',
                    !running && !completed && 'ml-auto'
                  )}
                />
              ) : null}
            </button>
          )
        })}
      </div>
    </nav>
  )
}
