import { memo } from 'react'
import { ChevronRight } from 'lucide-react'
import { translate } from '@/i18n/i18n'
import type { CommentMarkdownLinkClickHandler } from '@/components/sidebar/CommentMarkdown'
import type { RuntimeFileOperationArgs } from '@/runtime/runtime-file-client'
import { MessageRow } from './NativeChatMessageRow'
import type { NativeChatMessageDelivery } from './native-chat-message-delivery'
import type { NativeChatDeliveryActionHandler } from './use-native-chat-message-delivery'
import { NativeChatResolutionReceipt } from './NativeChatResolutionReceipt'
import { formatNativeChatDuration, NativeChatWorkingStatus } from './NativeChatWorkingStatus'
import { NATIVE_CHAT_TURN_STATUS_COPY } from '../../../../shared/native-chat-turn-status'
import { NativeChatTurnDiffRollup } from './NativeChatTurnDiffRollup'
import { NativeChatStepGroupSummary } from './NativeChatStepGroupSummary'
import { NATIVE_CHAT_ACTIVITY_BOX_HEIGHT } from './native-chat-turn-activity-projection'
import type { NativeChatTaskListPredecessors } from './native-chat-task-list-history'
import type { NativeChatTranscriptSlot } from './native-chat-transcript-slots'
import type { NativeChatDiffReveal, NativeChatDiffTarget } from './native-chat-turn-diffs'

/** Everything a row needs that is the same for every row. Held as one memoized
 *  object so a row's props change only when that row's own slot does. */
export type NativeChatTranscriptRowContext = {
  expandSignal: boolean
  showTurnStatus: boolean
  revealedDiff: NativeChatDiffReveal | null
  taskListPredecessors: ReadonlyMap<string, NativeChatTaskListPredecessors>
  expandedTurnIds: ReadonlySet<string>
  /** Status of each message the person sent that has not settled into the transcript. */
  deliveryByMessageId?: ReadonlyMap<string, NativeChatMessageDelivery>
  onDeliveryAction?: NativeChatDeliveryActionHandler
  allowFileUriLinks: boolean
  runtimeContext?: RuntimeFileOperationArgs | null
  onLinkClick?: CommentMarkdownLinkClickHandler
  onToggleExpandedTurn: (turnKey: string) => void
  onScrollMessageToTop: (element: HTMLElement) => void
  onRevealDiff: (target: NativeChatDiffTarget) => void
  /** The running turn's indicator, drawn under that turn's prompt so it sits where
   *  the settled "Worked for" row will, above the turn's steps. */
  activeTurnLine?: { messageId: string; node: React.ReactNode } | null
}

/** One transcript row: the message (or the receipt standing in for it), the turn
 *  status under it, and the turn's diff rollup.
 *
 *  These three were siblings in the transcript column and took their spacing from
 *  it. Windowing needs one element per row to position and measure, so the
 *  wrapper carries that spacing itself — the gap BETWEEN rows is the window's. */
export const NativeChatTranscriptRow = memo(function NativeChatTranscriptRow({
  slot,
  context
}: {
  slot: NativeChatTranscriptSlot
  context: NativeChatTranscriptRowContext
}): React.JSX.Element {
  const { message, turnKey, status, receipt, turnDiff } = slot
  const predecessors = context.taskListPredecessors.get(message.id)
  const expanded = turnKey ? context.expandedTurnIds.has(turnKey) : undefined
  if (slot.stepGroup) {
    return (
      <div className="flex flex-col gap-2" data-native-chat-step-group={slot.stepGroup.key}>
        <NativeChatStepGroupSummary
          group={slot.stepGroup}
          onToggle={() => context.onToggleExpandedTurn(slot.stepGroup!.key)}
        />
        {slot.stepGroup.expanded ? (
          <div
            data-native-chat-activity-box
            className="scrollbar-sleek relative flex flex-col gap-5 overflow-y-auto overscroll-contain rounded-md border border-border/60 bg-muted/20 p-3"
            style={{ maxHeight: NATIVE_CHAT_ACTIVITY_BOX_HEIGHT }}
          >
            {slot.stepGroup.steps.map((step) => (
              <NativeChatTranscriptRow key={step.message.id} slot={step} context={context} />
            ))}
          </div>
        ) : null}
        {context.activeTurnLine?.messageId === message.id ? context.activeTurnLine.node : null}
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-5" data-native-chat-activity-count={slot.activityCount}>
      {receipt ? (
        <NativeChatResolutionReceipt body={receipt} />
      ) : (
        <MessageRow
          message={message}
          previousTodoWrite={predecessors?.todowrite}
          previousUpdatePlan={predecessors?.update_plan}
          revealedDiff={
            context.revealedDiff?.messageId === message.id ? context.revealedDiff : undefined
          }
          expandSignal={context.expandSignal}
          activeTurnIsWorking={slot.activeTurnIsWorking}
          onScrollMessageToTop={context.onScrollMessageToTop}
          onLinkClick={context.onLinkClick}
          allowFileUriLinks={context.allowFileUriLinks}
          delivery={context.deliveryByMessageId?.get(message.id)}
          onDeliveryAction={
            context.onDeliveryAction
              ? (action) => context.onDeliveryAction!(message.id, action)
              : undefined
          }
          structuredActivityUi={context.showTurnStatus}
          activityExpandOverride={expanded}
          runtimeContext={context.runtimeContext}
        />
      )}
      {context.activeTurnLine?.messageId === message.id ? context.activeTurnLine.node : null}
      {status ? (
        <NativeChatWorkingStatus
          startedAt={status.startedAt}
          thinking={status.thinking}
          workedSeconds={status.workedSeconds}
          expanded={expanded === true}
          onToggleExpanded={
            status.workedSeconds != null && turnKey
              ? () => context.onToggleExpandedTurn(turnKey)
              : undefined
          }
        />
      ) : null}
      {!status && slot.activityCount && turnKey && !slot.activeTurnIsWorking ? (
        <button
          type="button"
          data-native-chat-turn-details
          className="flex min-h-8 w-full items-center gap-1 border-b border-border text-left text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          // Why: a turn already settled when the chat loaded draws this row instead of the live
          // status button; both open the same steps and must be reachable by the same name.
          aria-label={translate(
            'components.native-chat.status.toggleDetails',
            NATIVE_CHAT_TURN_STATUS_COPY.toggleDetails
          )}
          aria-expanded={expanded === true}
          onClick={() => context.onToggleExpandedTurn(turnKey)}
        >
          {slot.activityWorkedSeconds !== undefined
            ? translate(
                'components.native-chat.status.workedFor',
                NATIVE_CHAT_TURN_STATUS_COPY.workedFor,
                { value0: formatNativeChatDuration(slot.activityWorkedSeconds) }
              )
            : translate(
                'components.native-chat.status.processedSteps',
                'Processed {{count}} steps',
                {
                  count: slot.activityCount
                }
              )}
          <ChevronRight
            className={`size-3.5 transition-transform${expanded ? ' rotate-90' : ''}`}
          />
        </button>
      ) : null}
      {slot.expandedActivity?.length ? (
        <div
          data-native-chat-activity-box
          className="scrollbar-sleek relative -mt-3 flex flex-col gap-5 overflow-y-auto overscroll-contain rounded-md border border-border/60 bg-muted/20 p-3"
          style={{ maxHeight: NATIVE_CHAT_ACTIVITY_BOX_HEIGHT }}
        >
          {slot.expandedActivity.map((step) => (
            <NativeChatTranscriptRow key={step.message.id} slot={step} context={context} />
          ))}
        </div>
      ) : null}
      {turnDiff ? (
        <NativeChatTurnDiffRollup diff={turnDiff} onReveal={context.onRevealDiff} />
      ) : null}
    </div>
  )
})
