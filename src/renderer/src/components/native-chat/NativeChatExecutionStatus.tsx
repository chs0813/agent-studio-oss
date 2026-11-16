import { AlertCircle, CheckCircle2, Clock3, Loader2, PauseCircle, Wrench } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { translate } from '@/i18n/i18n'
import type {
  AgentStateHistoryEntry,
  AgentStatusState
} from '../../../../shared/agent-status-types'
import type {
  NativeChatSessionStatus,
  NativeChatTurnLifecycle
} from '../../../../shared/native-chat-types'
import {
  deriveNativeChatExecutionStatus,
  type NativeChatExecutionPhase
} from './native-chat-execution-status'

export type NativeChatExecutionStatusProps = Readonly<{
  sessionStatus: NativeChatSessionStatus
  lifecycle?: NativeChatTurnLifecycle
  hookState: AgentStatusState | null
  stateStartedAt: number | null
  lastSignalAt: number | null
  toolName?: string | null
  toolInput?: string | null
  stateHistory?: readonly AgentStateHistoryEntry[]
  outputPreview?: string | null
  error?: string | null
}>

const PHASE_ICONS: Record<NativeChatExecutionPhase, typeof Loader2> = {
  idle: Loader2,
  loading: Loader2,
  working: Loader2,
  waiting: PauseCircle,
  blocked: PauseCircle,
  interrupted: PauseCircle,
  completed: CheckCircle2,
  error: AlertCircle
}

export function NativeChatExecutionStatus(
  props: NativeChatExecutionStatusProps
): React.JSX.Element | null {
  const [now, setNow] = useState(() => Date.now())
  const status = deriveNativeChatExecutionStatus({
    sessionStatus: props.sessionStatus,
    hookState: props.hookState,
    lifecycleState: props.lifecycle?.state ?? null,
    now,
    lastSignalAt: props.lastSignalAt,
    stateStartedAt: props.stateStartedAt
  })
  useEffect(() => {
    if (!status.active) {
      return
    }
    const timer = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(timer)
  }, [status.active])
  const terminal =
    status.phase === 'completed' || status.phase === 'interrupted' || status.phase === 'error'
  const hasEvidence = status.active || terminal || Boolean(props.error?.trim())
  if (!hasEvidence) {
    return null
  }

  const Icon = PHASE_ICONS[status.phase]
  const safeToolInput = props.toolInput ? redactActivityPreview(props.toolInput) : null
  const history = props.stateHistory?.slice(-3) ?? []
  const output = props.outputPreview?.trim() ?? ''

  return (
    <section
      className="mx-auto mb-3 w-full max-w-4xl rounded-lg border bg-muted/30 px-3 py-2 text-xs"
      aria-live="polite"
      aria-label={translate('components.native-chat.execution.ariaLabel', 'Agent execution status')}
      data-testid="native-chat-execution-status"
    >
      <div className="flex items-center gap-2">
        <Icon
          className={status.active ? 'size-3.5 animate-pulse' : 'size-3.5'}
          aria-hidden="true"
        />
        <span className="font-medium">{phaseLabel(status.phase)}</span>
        {status.active ? (
          <Badge variant={status.stale ? 'destructive' : 'secondary'}>
            {status.stale
              ? translate('components.native-chat.execution.noRecentSignal', 'No recent signals')
              : translate('components.native-chat.execution.inProgress', 'In progress')}
          </Badge>
        ) : terminal ? (
          <Badge variant={status.phase === 'error' ? 'destructive' : 'secondary'}>
            {status.phase === 'error'
              ? translate('components.native-chat.execution.failed', 'Failed')
              : translate('components.native-chat.execution.finished', 'Complete')}
          </Badge>
        ) : null}
        {status.elapsedMs !== null ? (
          <span className="ml-auto inline-flex items-center gap-1 text-muted-foreground">
            <Clock3 className="size-3" aria-hidden="true" />
            {formatDuration(status.elapsedMs)}
          </span>
        ) : null}
      </div>

      {props.toolName ? (
        <div className="mt-1.5 flex items-start gap-1.5 text-muted-foreground">
          <Wrench className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
          <span>
            {translate('components.native-chat.execution.currentStep', 'Current step')}:{' '}
            <code className="font-mono text-foreground">{props.toolName}</code>
            {safeToolInput ? <span className="ml-1 break-all">{safeToolInput}</span> : null}
          </span>
        </div>
      ) : null}

      {history.length > 0 ? (
        <div className="mt-1.5 flex flex-wrap gap-x-2 gap-y-1 text-muted-foreground">
          <span>{translate('components.native-chat.execution.process', 'Execution process')}:</span>
          {history.map((entry) => (
            <span
              key={`${entry.startedAt}-${entry.state}`}
              className="inline-flex items-center gap-1"
            >
              <span aria-hidden="true">→</span>
              {stateLabel(entry.state)}
            </span>
          ))}
        </div>
      ) : null}

      {status.stale ? (
        <p className="mt-1.5 text-amber-700 dark:text-amber-300">
          {translate(
            'components.native-chat.execution.staleHelp',
            'No new run signals recently; the task may be waiting for a tool or human input. Check the Terminal status.'
          )}
        </p>
      ) : null}

      {props.error ? <p className="mt-1.5 text-destructive">{props.error}</p> : null}

      {terminal && output ? (
        <div className="mt-1.5 border-t pt-1.5">
          <span className="font-medium">
            {translate('components.native-chat.execution.finalOutput', 'Completion summary')}
          </span>
          <p className="mt-0.5 whitespace-pre-wrap break-words text-muted-foreground">
            {truncate(output, 420)}
          </p>
        </div>
      ) : null}
    </section>
  )
}

function stateLabel(state: AgentStatusState): string {
  if (state === 'working') {
    return translate('components.native-chat.execution.stateWorking', 'Working')
  }
  if (state === 'waiting') {
    return translate('components.native-chat.execution.stateWaiting', 'Waiting')
  }
  if (state === 'blocked') {
    return translate('components.native-chat.execution.stateBlocked', 'Blocked')
  }
  return translate('components.native-chat.execution.stateDone', 'Done')
}

function phaseLabel(phase: NativeChatExecutionPhase): string {
  switch (phase) {
    case 'loading':
      return translate('components.native-chat.execution.loading', '正在连接')
    case 'working':
      return translate('components.native-chat.execution.working', '正在执行')
    case 'waiting':
      return translate('components.native-chat.execution.waiting', '等待输入或工具结果')
    case 'blocked':
      return translate('components.native-chat.execution.blocked', '等待处理')
    case 'completed':
      return translate('components.native-chat.execution.completed', '任务已完成')
    case 'interrupted':
      return translate('components.native-chat.execution.interrupted', '任务已中断')
    case 'error':
      return translate('components.native-chat.execution.error', '执行失败')
    case 'idle':
      return translate('components.native-chat.execution.idle', '已就绪')
  }
}

function formatDuration(durationMs: number): string {
  const seconds = Math.floor(durationMs / 1_000)
  if (seconds < 60) {
    return `${seconds}s`
  }
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`
}

function truncate(value: string, maxLength: number): string {
  return value.length > maxLength ? `${value.slice(0, maxLength)}…` : value
}

function redactActivityPreview(value: string): string {
  return truncate(
    value.replace(
      /((?:api[_-]?key|token|password|secret|authorization)\s*[:=]\s*)([^\s,}]+)/gi,
      '$1•••'
    ),
    180
  )
}
