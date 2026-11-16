import { useEffect, useState } from 'react'
import { translate } from '@/i18n/i18n'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '../ui/sheet'
import { StudioTicketList } from '../tickets/StudioTicketList'
import {
  readPendingRoomFocus,
  setPendingRoomFocus,
  subscribePendingRoomFocus
} from './studio-pending-room-focus'
function pendingTicketId(): string | null {
  const target = readPendingRoomFocus()?.target
  return target?.kind === 'ticket' && target.roomId === null ? target.ticketId : null
}
/** This holds a selected identity only; the original ticket detail reads its own facts. */
export function DashboardTicketDetailsSheet(): React.JSX.Element {
  const [ticketId, setTicketId] = useState(pendingTicketId)
  useEffect(
    () =>
      subscribePendingRoomFocus(() => {
        const next = pendingTicketId()
        if (next) {
          setTicketId(next)
        }
      }),
    []
  )
  function close(): void {
    if (pendingTicketId() === ticketId) {
      setPendingRoomFocus(null)
    }
    setTicketId(null)
  }
  return (
    <Sheet
      open={ticketId !== null}
      onOpenChange={(open) => {
        if (!open) {
          close()
        }
      }}
    >
      <SheetContent className="scrollbar-sleek w-full overflow-y-auto sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>
            {translate(
              'agentStudio.cockpitOperations.ticketDetails',
              'Original work order details'
            )}
          </SheetTitle>
          <SheetDescription>{ticketId}</SheetDescription>
        </SheetHeader>
        <div className="p-4">
          {ticketId ? (
            <StudioTicketList key={ticketId} requestedTicketId={ticketId} agentName={(id) => id} />
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  )
}
