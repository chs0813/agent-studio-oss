import { Badge } from '@/components/ui/badge'
import { translate, getIntlLocale } from '@/i18n/i18n'
import type { StudioRuntimeEvent } from '../../../../shared/studio-runtime-events'
function reasonLabel(reason: string | null): string {
  switch (reason) {
    case 'subscription_identity_unverified':
      return translate(
        'agentStudio.dataPages.subscriptions.identityUnknown',
        'Subscription identity is not verified'
      )
    case 'subscription_usage_unknown':
      return translate(
        'agentStudio.dataPages.subscriptions.quotaUnknown',
        'Quota evidence is missing or expired'
      )
    case 'subscription_affinity':
      return translate(
        'agentStudio.dataPages.subscriptions.affinity',
        'Keep the same account for this session'
      )
    case 'subscription_execution_unverifiable':
      return translate(
        'agentStudio.dataPages.subscriptions.uncertain',
        'Execution status is unverifiable; wait for its owner'
      )
    case 'subscription_execution_busy':
      return translate(
        'agentStudio.dataPages.subscriptions.busy',
        'Wait for the current turn to finish'
      )
    case 'subscription_threshold':
      return translate(
        'agentStudio.dataPages.subscriptions.thresholdReached',
        'The quota threshold was reached'
      )
    case 'subscription_pool_exhausted':
      return translate(
        'agentStudio.dataPages.subscriptions.poolExhausted',
        'All accounts are exhausted; handoff needs approval'
      )
    case 'subscription_threshold_no_candidate':
      return translate(
        'agentStudio.dataPages.subscriptions.noCandidate',
        'No verified replacement account is available'
      )
    case 'subscription_candidates_unreadable':
      return translate(
        'agentStudio.dataPages.subscriptions.candidatesUnreadable',
        'Could not read the usage of the other accounts; see each account for the reason'
      )
    case 'subscription_quota_refused':
      return translate(
        'agentStudio.dataPages.subscriptions.quotaRefused',
        'The signed-in account ran out of usage'
      )
    case 'subscription_login_refused':
      return translate(
        'agentStudio.dataPages.subscriptions.loginRefused',
        "The signed-in account's sign-in expired and could not be renewed"
      )
    case 'subscription_candidates_signed_out':
      return translate(
        'agentStudio.dataPages.subscriptions.candidatesSignedOut',
        "The other accounts' sign-in has expired; sign in to one of them again"
      )
    case 'subscription_preferred_return':
      return translate(
        'agentStudio.dataPages.subscriptions.preferredReturn',
        'Return to an earlier account that has headroom again'
      )
    case 'subscription_remote_owner_required':
      return translate(
        'agentStudio.dataPages.subscriptions.remoteOwner',
        'The remote execution owner must decide'
      )
    case null:
    default:
      return translate(
        'agentStudio.dataPages.subscriptions.originalEvent',
        'Read the original runtime event'
      )
  }
}
function actionLabel(action: string): string {
  switch (action) {
    case 'keep':
      return translate('agentStudio.dataPages.subscriptions.keep', 'Keep account')
    case 'rotate':
      return translate('agentStudio.dataPages.subscriptions.rotate', 'Rotate account')
    case 'wait':
      return translate('agentStudio.dataPages.subscriptions.wait', 'Wait')
    case 'handoff_required':
      return translate('agentStudio.dataPages.subscriptions.handoff', 'Approval required')
    default:
      return translate('agentStudio.dataPages.common.unknown', 'Unknown')
  }
}
export function SubscriptionDecisionList({
  events,
  available
}: {
  events: StudioRuntimeEvent[]
  available: boolean
}): React.JSX.Element {
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        {translate(
          'agentStudio.dataPages.subscriptions.historyHint',
          'Rotation decisions among the latest 30 quota events, read from the original runtime event owner.'
        )}
      </p>
      {!available ? (
        <p role="status">
          {translate(
            'agentStudio.dataPages.subscriptions.historyUnavailable',
            'The runtime decision owner is unavailable.'
          )}
        </p>
      ) : events.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {translate(
            'agentStudio.dataPages.subscriptions.noDecisions',
            'No rotation decisions in this window'
          )}
        </p>
      ) : (
        events.map((event) => (
          <article key={event.id} className="space-y-2 rounded-lg border p-4">
            <Badge variant="secondary">{actionLabel(event.state)}</Badge>
            <p className="text-sm">{reasonLabel(event.reason)}</p>
            <p className="text-xs text-muted-foreground">
              {new Date(event.at).toLocaleString(getIntlLocale())} · {event.objectId}
            </p>
          </article>
        ))
      )}
    </div>
  )
}
