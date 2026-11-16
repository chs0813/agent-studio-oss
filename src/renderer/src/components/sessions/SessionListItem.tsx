import { memo } from 'react'
import { Clock, FolderOpen, GitBranch, MessageSquare, Pin, PinOff, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { translate } from '@/i18n/i18n'
import { Badge } from '@/components/ui/badge'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import type { UnifiedSessionEntry, SessionResumability } from './types'

const SYSTEM_COLORS: Record<string, string> = {
  claude: 'bg-blue-500/20 text-blue-600 dark:text-blue-400',
  hermes: 'bg-purple-500/20 text-purple-600 dark:text-purple-400',
  openclaw: 'bg-orange-500/20 text-orange-600 dark:text-orange-400',
  codex: 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400',
  grok: 'bg-pink-500/20 text-pink-600 dark:text-pink-400'
}

const RESUME_LABELS: Record<SessionResumability, string> = {
  resumable: '可继续',
  recoverable: '可恢复',
  readonly: '只读',
  blocked: '阻塞',
  unknown: '未知'
}

function formatRelativeTime(iso: string | null): string {
  if (!iso) {
    return '—'
  }
  const diff = Date.now() - new Date(iso).getTime()
  const minutes = Math.floor(diff / 60_000)
  const hours = Math.floor(diff / 3_600_000)
  const days = Math.floor(diff / 86_400_000)
  if (minutes < 1) {
    return '刚刚'
  }
  if (minutes < 60) {
    return `${minutes} 分钟前`
  }
  if (hours < 24) {
    return `${hours} 小时前`
  }
  if (days < 7) {
    return `${days} 天前`
  }
  return new Date(iso).toLocaleDateString()
}

function formatTokenCount(n: number): string {
  if (n < 1000) {
    return String(n)
  }
  if (n < 1_000_000) {
    return `${(n / 1000).toFixed(1)}k`
  }
  return `${(n / 1_000_000).toFixed(1)}M`
}

type SessionListItemProps = {
  entry: UnifiedSessionEntry
  onPin?: (entry: UnifiedSessionEntry) => void
  onHide?: (entry: UnifiedSessionEntry) => void
  onFocus?: (entry: UnifiedSessionEntry) => void
}

function SessionListItem({ entry, onPin, onHide, onFocus }: SessionListItemProps) {
  const sysColor = SYSTEM_COLORS[entry.system] ?? 'bg-muted text-muted-foreground'
  // This directory is a read-only projection. A resumable transcript is not
  // necessarily attached to a current Studio pane, so only an authoritative
  // live-pane focus mapping makes the row actionable.
  const canOpen = entry.canFocus

  return (
    <div
      className={cn(
        'group flex items-start gap-2 rounded-md border border-transparent px-2 py-1.5',
        'hover:bg-accent/50 hover:border-border transition-colors',
        canOpen
          ? 'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
          : 'cursor-default',
        entry.running && 'border-l-2 border-l-emerald-500'
      )}
      role={canOpen ? 'button' : undefined}
      tabIndex={canOpen ? 0 : undefined}
      aria-label={
        canOpen
          ? `${translate('agentStudio.sessionItem.open', 'Open session:')}${entry.title ?? entry.sessionId}`
          : undefined
      }
      title={
        canOpen
          ? undefined
          : translate('agentStudio.sessionItem.historyOnlyHint', '只读历史；当前没有可定位的会话')
      }
      onClick={() => {
        if (canOpen) {
          onFocus?.(entry)
        }
      }}
      onKeyDown={(event) => {
        if (canOpen && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault()
          onFocus?.(entry)
        }
      }}
    >
      {/* System badge */}
      <div className={cn('mt-0.5 shrink-0 rounded px-1 py-0.5 text-xs font-medium', sysColor)}>
        {entry.system.slice(0, 3).toUpperCase()}
      </div>

      {/* Content */}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-sm font-medium">
            {entry.title ?? entry.sessionId.slice(0, 12)}
          </span>
          {entry.running && (
            <span
              className="relative flex h-1.5 w-1.5 shrink-0"
              aria-label={translate('agentStudio.sessionItem.running', 'Running')}
            >
              <span className="absolute inset-0 animate-ping rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" />
            </span>
          )}
          {entry.pinned && <Pin className="h-3 w-3 shrink-0 text-amber-500" />}
        </div>

        {/* Metadata row */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
          {entry.cwd && (
            <span className="flex items-center gap-0.5 truncate max-w-[140px]">
              <FolderOpen className="h-3 w-3 shrink-0" />
              <span className="truncate">{entry.cwd.split('/').pop()}</span>
            </span>
          )}
          {entry.branch && (
            <span className="flex items-center gap-0.5">
              <GitBranch className="h-3 w-3 shrink-0" />
              {entry.branch}
            </span>
          )}
          {entry.messageCount > 0 && (
            <span className="flex items-center gap-0.5">
              <MessageSquare className="h-3 w-3 shrink-0" />
              {entry.messageCount}
            </span>
          )}
          {entry.totalTokens > 0 && (
            <span className="text-[10px] text-muted-foreground/60">
              {formatTokenCount(entry.totalTokens)}{' '}
              {translate('agentStudio.sessionItem.tokens', 'Tokens')}
            </span>
          )}
          <span className="flex items-center gap-0.5">
            <Clock className="h-3 w-3 shrink-0" />
            {formatRelativeTime(entry.modifiedAt ?? entry.createdAt)}
          </span>
        </div>
      </div>

      {/* Right-side badges */}
      <div className="flex shrink-0 flex-col items-end gap-1">
        <Badge
          variant={entry.canResume ? 'secondary' : 'outline'}
          className="text-[10px] px-1.5 py-0"
        >
          {RESUME_LABELS[entry.resumability]}
        </Badge>
        {entry.canFocus && (
          <Badge
            variant="default"
            className="text-[10px] px-1.5 py-0 bg-emerald-600 hover:bg-emerald-700"
          >
            {translate('agentStudio.sessionItem.focus', 'Focus')}
          </Badge>
        )}
        {!entry.canFocus && entry.canResume && (
          <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
            {translate('agentStudio.sessionItem.historyOnly', '仅历史')}
          </Badge>
        )}
        {entry.transport && (
          <Badge variant="outline" className="text-[10px] px-1.5 py-0">
            {entry.transport}
          </Badge>
        )}
      </div>

      {/* Context menu */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            className="opacity-0 group-hover:opacity-100 shrink-0 rounded p-0.5 hover:bg-accent transition-opacity"
            aria-label={translate('agentStudio.sessionItem.options', 'Session options')}
            onClick={(event) => event.stopPropagation()}
          >
            <svg className="h-4 w-4 text-muted-foreground" viewBox="0 0 16 16" fill="currentColor">
              <circle cx="8" cy="3" r="1.5" />
              <circle cx="8" cy="8" r="1.5" />
              <circle cx="8" cy="13" r="1.5" />
            </svg>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {onFocus && (
            <DropdownMenuItem onClick={() => onFocus(entry)} disabled={!canOpen}>
              {translate('agentStudio.sessionItem.openMenu', 'Open session')}
            </DropdownMenuItem>
          )}
          {onPin && (
            <DropdownMenuItem onClick={() => onPin(entry)}>
              {entry.pinned ? (
                <>
                  <PinOff className="mr-2 h-4 w-4" />
                  {translate('agentStudio.sessionItem.removeLongTerm', 'Remove from Long-term')}
                </>
              ) : (
                <>
                  <Pin className="mr-2 h-4 w-4" />
                  {translate('agentStudio.sessionItem.addLongTerm', 'Add to Long-term')}
                </>
              )}
            </DropdownMenuItem>
          )}
          {onHide && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => onHide(entry)} className="text-destructive">
                <X className="mr-2 h-4 w-4" />
                {translate('agentStudio.sessionItem.hide', 'Hide from list')}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

export default memo(SessionListItem)
