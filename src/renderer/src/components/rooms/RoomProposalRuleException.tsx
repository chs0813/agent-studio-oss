import { translate } from '@/i18n/i18n'
import type { StudioApprovalEntry } from '../../../../shared/studio-approval'
export function RoomProposalRuleException({
  exception
}: {
  exception: NonNullable<StudioApprovalEntry['proposalRuleException']>
}) {
  return (
    <section className="space-y-1 rounded border p-2 text-xs" data-proposal-rule-exception>
      <p className="font-medium">
        {translate('studio.proposalRuleException.title', 'Weekly proposal limit exception')}
      </p>
      <p>{exception.reason}</p>
      <p>
        {exception.userSpecified
          ? translate('studio.proposalRuleException.userSpecified', 'Specified by the user')
          : translate('studio.proposalRuleException.specialCase', 'Special circumstances')}
      </p>
      <p className="text-muted-foreground">
        {translate(
          'studio.proposalRuleException.userOnly',
          'Only the user can approve this exception; the chief cannot approve on their behalf.'
        )}
      </p>
    </section>
  )
}
