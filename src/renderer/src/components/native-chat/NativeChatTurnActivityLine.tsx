import { ChevronRight, Loader2 } from 'lucide-react'
import { translate } from '@/i18n/i18n'
import type { NativeChatTurnActivity } from '../../../../shared/native-chat-turn-activity'
import {
  describeNativeChatActiveTurnLabel,
  NATIVE_CHAT_TURN_STATUS_COPY,
  type NativeChatTurnStatus
} from '../../../../shared/native-chat-turn-status'
import { useNativeChatElapsedSeconds } from './use-native-chat-elapsed-seconds'
import type { NativeChatRunningStep } from './use-native-chat-running-step'

/** The live turn's one indicator: a spinner plus whatever the turn can say about
 *  itself — the provider's activity text, else that it is reasoning, else how
 *  long it has been working. A settled turn keeps its own `NativeChatWorkingStatus`
 *  row; this one is only ever rendered while the turn is in flight. */
export function NativeChatTurnActivityLine({
  activity,
  status,
  step,
  expanded = false,
  onToggleExpanded
}: {
  activity?: NativeChatTurnActivity | null
  status?: NativeChatTurnStatus | null
  /** The step in flight, so a long tool run or a pending approval is visible. */
  step?: NativeChatRunningStep | null
  expanded?: boolean
  /** Present when the running turn has folded steps; the line then opens them. */
  onToggleExpanded?: () => void
}): React.JSX.Element {
  const thinking = status?.thinking === true
  // The clock only ticks when its number is the label; activity text and
  // "Thinking" carry no duration.
  const counting = status != null && !thinking && !activity?.text
  const elapsedSeconds = useNativeChatElapsedSeconds(status?.startedAt ?? null, counting)
  const resolved = describeNativeChatActiveTurnLabel({
    activityText: activity?.text,
    thinking,
    elapsedSeconds
  })
  const label =
    resolved.source === 'activity'
      ? resolved.text
      : status == null
        ? translate('components.native-chat.status.working', 'Working…')
        : resolved.key === 'thinking'
          ? translate(
              'components.native-chat.status.thinking',
              NATIVE_CHAT_TURN_STATUS_COPY.thinking
            )
          : translate(
              'components.native-chat.status.workingFor',
              NATIVE_CHAT_TURN_STATUS_COPY.workingFor,
              { value0: resolved.duration }
            )

  const body = (
    <>
      <Loader2 aria-hidden className="size-4 shrink-0 animate-spin motion-reduce:animate-none" />
      <span className="min-w-0 truncate text-foreground/85">{label}</span>
      {step ? (
        <span
          data-native-chat-running-step={step.kind}
          className={`min-w-0 truncate${step.kind === 'approval' ? ' text-amber-600 dark:text-amber-400' : ''}`}
        >
          {'· '}
          {step.kind === 'approval'
            ? translate(
                'components.native-chat.status.awaitingApproval',
                'Waiting for your approval: {{value0}}',
                { value0: step.tool }
              )
            : translate('components.native-chat.status.runningTool', 'Running {{value0}}', {
                value0: step.tool
              })}
        </span>
      ) : null}
      {onToggleExpanded ? (
        <ChevronRight
          aria-hidden
          className={`size-3.5 shrink-0 transition-transform${expanded ? ' rotate-90' : ''}`}
        />
      ) : null}
    </>
  )
  const className =
    'flex min-h-6 items-center gap-1.5 text-sm leading-relaxed text-muted-foreground'
  return onToggleExpanded ? (
    <button
      type="button"
      className={`${className} w-full text-left hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
      data-native-chat-turn-activity="true"
      data-native-chat-turn-status="active"
      aria-live="polite"
      aria-atomic="true"
      aria-expanded={expanded}
      onClick={onToggleExpanded}
    >
      {body}
    </button>
  ) : (
    <div
      className={className}
      data-native-chat-turn-activity="true"
      data-native-chat-turn-status="active"
      aria-live="polite"
      aria-atomic="true"
    >
      {body}
    </div>
  )
}
