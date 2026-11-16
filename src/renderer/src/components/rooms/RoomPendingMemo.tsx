import { useEffect, useMemo, useRef } from 'react'
import type { RoomV2Event } from '../../../../shared/room-v2-types'
import { roomDecisionMemos } from '../../../../shared/room-decision-memos'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import { RoomDecisionMemoCard } from './RoomDecisionMemoCard'
import {
  focusPendingElement,
  setPendingRoomFocus,
  usePendingRoomFocus
} from '../studio-ops/studio-pending-room-focus'

/** A bounded jump to an older memo; the regular timeline keeps its own pagination and live tail. */
export function RoomPendingMemo({
  events
}: {
  events: readonly RoomV2Event[]
}): React.JSX.Element | null {
  const focus = usePendingRoomFocus()
  const ref = useRef<HTMLDivElement>(null)
  const memos = useMemo(
    () => roomDecisionMemos([...(focus?.events ?? []), ...events]),
    [focus, events]
  )
  useEffect(() => {
    focusPendingElement(ref.current)
  }, [focus])
  if (focus?.target.kind !== 'decision_memo') {
    return null
  }
  const target = focus.target
  const event = focus.events.find((entry) => entry.id === target.eventId)
  const view = memos.get(target.eventId)
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className="min-h-0 flex-1 overflow-y-auto p-4 scrollbar-sleek"
      data-room-pending-memo
    >
      <Button
        size="sm"
        variant="outline"
        className="mb-3"
        onClick={() => setPendingRoomFocus(null)}
      >
        {translate('agentStudio.pendingActions.backToConversation', '返回最新会话')}
      </Button>
      {event && view ? (
        <RoomDecisionMemoCard
          roomId={target.roomId}
          eventId={event.id}
          body={event.body ?? ''}
          view={view}
        />
      ) : null}
    </div>
  )
}
