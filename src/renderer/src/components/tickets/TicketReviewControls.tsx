import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { ticketCopy as copy } from '@/i18n/studio-ticket-copy'

/**
 * Accept or return a delivered or escalated ticket, with the return note. Used by the ticket list
 * and by the pending inbox, so the operator can decide without finding the card in its Room.
 */
export function TicketReviewControls({
  ticketId,
  onReviewed
}: {
  ticketId: string
  onReviewed: () => Promise<void> | void
}): React.JSX.Element {
  const [returning, setReturning] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const review = async (verdict: 'accept' | 'return'): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await window.api.roomV2.reviewTicket({
        ticketId,
        verdict,
        ...(verdict === 'return' ? { note } : {})
      })
      setReturning(false)
      setNote('')
      await onReviewed()
    } catch {
      setError(copy('failed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="grid gap-2">
      {returning ? (
        <>
          <Textarea
            aria-label={copy('returnNote')}
            placeholder={copy('returnNote')}
            value={note}
            rows={3}
            maxLength={4000}
            onChange={(event) => setNote(event.target.value)}
          />
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={busy || !note.trim()}
              data-ticket-return
              onClick={() => void review('return')}
            >
              {copy('send')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setReturning(false)}>
              {copy('cancel')}
            </Button>
          </div>
        </>
      ) : (
        <div className="flex gap-2">
          <Button
            size="sm"
            disabled={busy}
            data-ticket-accept
            onClick={() => void review('accept')}
          >
            {copy('accept')}
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setReturning(true)}>
            {copy('return')}
          </Button>
        </div>
      )}
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}
