import type { RoomV2Event } from '../../../../shared/room-v2-types'
import { translate } from '@/i18n/i18n'
export function RoomClaudeAiConnectorEvent({ event }: { event: RoomV2Event }) {
  const request = event.claudeAiConnectorsRequest
  const grant = event.claudeAiConnectorsGrant
  const title = grant?.releasedAt
    ? translate('studio.claudeAiConnectors.released', 'Temporary connector authorization released')
    : grant
      ? translate(
          'studio.claudeAiConnectors.grantRecorded',
          'Temporary connector authorization approved'
        )
      : translate('studio.claudeAiConnectors.requestTitle', 'Request temporary connector access')
  const reason = request?.reason ?? grant?.reason
  const until = grant?.expiresAt
    ? new Date(grant.expiresAt).toLocaleString()
    : translate(
        'studio.claudeAiConnectors.untilTicketClosed',
        'Until the linked ticket is delivered or closed'
      )
  return (
    <div className="space-y-1 whitespace-pre-wrap">
      <p className="font-medium">{title}</p>
      {reason && <p>{reason}</p>}
      {grant && !grant.releasedAt && (
        <p className="text-xs text-muted-foreground">
          {translate(
            'studio.claudeAiConnectors.grantDetails',
            'Approved by {{approver}}; expires {{until}}',
            { approver: grant.grantedBy, until }
          )}
        </p>
      )}
      {(request?.ticketId ?? grant?.ticketId) && (
        <p className="text-xs text-muted-foreground">
          {translate('studio.claudeAiConnectors.relatedTicket', 'Ticket: {{ticketId}}', {
            ticketId: request?.ticketId ?? grant?.ticketId ?? ''
          })}
        </p>
      )}
    </div>
  )
}
