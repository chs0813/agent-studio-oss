import type {
  NativeChatContextCompaction,
  NativeChatContextUsage
} from '../../../../shared/native-chat-context-usage'
import { useState } from 'react'
import { Database } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { translate } from '@/i18n/i18n'

function tokenLabel(value: number): string {
  if (value >= 1_000_000) {
    return `${Number((value / 1_000_000).toFixed(1))}M`
  }
  if (value >= 1_000) {
    return `${Number((value / 1_000).toFixed(1))}K`
  }
  return String(Math.round(value))
}

export function currentOccupancy(usage: NativeChatContextUsage | null): number | null {
  if (usage?.measurement !== 'current_context' || !usage.contextWindowTokens) {
    return null
  }
  if (usage.source === 'claude_context_command' && usage.reportedPercentage !== undefined) {
    return Math.round(usage.reportedPercentage)
  }
  return Math.round((usage.usedTokens / usage.contextWindowTokens) * 100)
}

/** Share of the last request's input served from the provider's prompt cache. */
function cacheHitRate(usage: NativeChatContextUsage | null): number | null {
  if (!usage || usage.cachedInputTokens === null || !usage.inputTokens) {
    return null
  }
  return Math.round((usage.cachedInputTokens / usage.inputTokens) * 100)
}

function isHistoricalContext(usage: NativeChatContextUsage | null): boolean {
  if (!usage) {
    return false
  }
  const observedAt = Date.parse(usage.updatedAt)
  return Number.isFinite(observedAt) && Date.now() - observedAt > 10 * 60_000
}

/** A detail panel that opens on hover and stays open when clicked. */
function StatusDetails({
  lines,
  label,
  className,
  children
}: {
  lines: readonly string[]
  label: string
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  const [hovered, setHovered] = useState(false)
  const [pinned, setPinned] = useState(false)
  return (
    <Popover
      open={hovered || pinned}
      onOpenChange={(open) => {
        setPinned(open)
        if (!open) {
          setHovered(false)
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={label}
          className={`flex items-center gap-1 rounded px-1 py-0.5 hover:bg-accent/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${className ?? ''}`}
          onPointerEnter={() => setHovered(true)}
          onPointerLeave={() => setHovered(false)}
        >
          {children}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        className="w-auto max-w-72 space-y-1 p-2.5 text-xs"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        {lines.map((line, index) => (
          <p
            key={line}
            className={index === 0 ? 'font-medium text-foreground' : 'text-muted-foreground'}
          >
            {line}
          </p>
        ))}
      </PopoverContent>
    </Popover>
  )
}

function compactionLabel(compaction: NativeChatContextCompaction): string {
  const labels = {
    in_progress: translate('agentStudio.contextUsage.compacting', '正在压缩上下文'),
    completed: translate('agentStudio.contextUsage.compacted', '最近一次上下文压缩已完成'),
    failed: translate('agentStudio.contextUsage.compactionFailed', '上下文压缩失败'),
    cancelled: translate('agentStudio.contextUsage.compactionCancelled', '上下文压缩已取消')
  }
  return labels[compaction.status]
}

export function NativeChatContextUsageIndicator({
  usage,
  compaction = null,
  unavailableReason = translate('agentStudio.contextUsage.unknown', '当前会话上下文占用未知')
}: {
  usage: NativeChatContextUsage | null
  compaction?: NativeChatContextCompaction | null
  unavailableReason?: string | null
}): React.JSX.Element | null {
  if (!usage && !compaction && !unavailableReason) {
    return null
  }
  const occupancy = currentOccupancy(usage)
  const overCapacity = occupancy !== null && occupancy > 100
  const historical = isHistoricalContext(usage)
  const claudeEstimate = usage?.source === 'claude_context_command'
  const estimated = usage?.measurement === 'current_context' && usage.providerExact === false
  const used = tokenLabel(usage?.usedTokens ?? 0)
  const max = usage?.contextWindowTokens ? tokenLabel(usage.contextWindowTokens) : null
  const hitRate = cacheHitRate(usage)
  const updated = usage ? new Date(usage.updatedAt).toLocaleTimeString() : null
  const ringLines =
    occupancy === null
      ? [
          unavailableReason ??
            translate('agentStudio.contextUsage.unknown', '当前会话上下文占用未知')
        ]
      : [
          `${translate('agentStudio.contextUsage.current', '上下文')} ${estimated ? translate('agentStudio.contextUsage.approximate', 'Approx.') : ''}${occupancy}%${max ? ` · ${used} / ${max}` : ''}`,
          overCapacity ? translate('agentStudio.contextUsage.overLimit', '已超出') : null,
          claudeEstimate
            ? translate(
                'agentStudio.contextUsage.claudeEstimate',
                'Claude /context native estimate'
              )
            : estimated
              ? translate('agentStudio.contextUsage.nativeEstimate', 'Native estimate')
              : null,
          usage?.autoCompactBufferTokens !== undefined
            ? translate(
                'agentStudio.contextUsage.compactReserve',
                'Auto-compact reserve {{tokens}}',
                {
                  tokens: tokenLabel(usage.autoCompactBufferTokens)
                }
              )
            : null,
          historical ? translate('agentStudio.contextUsage.historical', 'Historical data') : null,
          updated
        ].filter((line): line is string => Boolean(line))
  if (compaction) {
    ringLines.push(compactionLabel(compaction))
  }
  const tokenLines = usage
    ? [
        `${used} tokens`,
        usage.inputTokens !== null
          ? translate('agentStudio.contextUsage.inputTokens', 'Input {{tokens}}', {
              tokens: tokenLabel(usage.inputTokens)
            })
          : null,
        usage.outputTokens !== null
          ? translate('agentStudio.contextUsage.outputTokens', 'Output {{tokens}}', {
              tokens: tokenLabel(usage.outputTokens)
            })
          : null,
        hitRate !== null
          ? translate('agentStudio.contextUsage.cacheHitRate', 'Cache hit {{rate}}%', {
              rate: hitRate
            })
          : null
      ].filter((line): line is string => Boolean(line))
    : []
  return (
    <div
      className="flex min-w-0 items-center gap-0.5 text-xs text-muted-foreground"
      aria-label={translate('agentStudio.contextUsage.label', 'Context usage')}
    >
      {usage ? (
        <StatusDetails
          lines={tokenLines}
          label={translate('agentStudio.contextUsage.tokenDetails', 'Token usage')}
        >
          <Database className="size-3.5" />
          {used}
        </StatusDetails>
      ) : null}
      <StatusDetails
        lines={ringLines}
        label={translate('agentStudio.contextUsage.current', '当前会话上下文占用')}
        className={overCapacity ? 'text-destructive' : undefined}
      >
        <svg
          className={`size-4 -rotate-90${occupancy === null ? ' opacity-40' : ''}${compaction?.status === 'in_progress' ? ' animate-pulse' : ''}`}
          viewBox="0 0 20 20"
          role="progressbar"
          aria-label={translate('agentStudio.contextUsage.current', '当前会话上下文占用')}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={occupancy === null ? undefined : Math.min(100, occupancy)}
        >
          <circle
            cx="10"
            cy="10"
            r="8"
            fill="none"
            stroke="currentColor"
            opacity="0.2"
            strokeWidth="3"
          />
          {occupancy !== null ? (
            <circle
              cx="10"
              cy="10"
              r="8"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              strokeDasharray={`${Math.min(100, occupancy) * 0.503} 50.3`}
            />
          ) : null}
        </svg>
      </StatusDetails>
    </div>
  )
}

/** Context usage footer for a live session's reported usage and compaction state. */
export function NativeChatSessionContextUsage({
  session
}: {
  session: {
    contextUsage?: NativeChatContextUsage | null
    contextCompaction?: NativeChatContextCompaction | null
  }
}): React.JSX.Element | null {
  return (
    <NativeChatContextUsageIndicator
      usage={session.contextUsage ?? null}
      compaction={session.contextCompaction ?? null}
    />
  )
}
