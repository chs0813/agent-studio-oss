import { formatAgentTypeLabel } from '../../../../shared/agent-type-label'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { translate, getIntlLocale } from '@/i18n/i18n'
import type { StudioSubscriptionSnapshot } from '../../../../shared/studio-subscriptions'
export function SubscriptionPool({
  snapshot
}: {
  snapshot: StudioSubscriptionSnapshot
}): React.JSX.Element {
  const unknown = translate('agentStudio.dataPages.common.unknown', 'Unknown')
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {snapshot.providers.map((provider) => (
        <section key={provider.provider} className="space-y-3">
          <h2 className="flex items-center gap-2 font-semibold">
            {formatAgentTypeLabel(provider.provider)}
            <Badge variant="secondary">{provider.accounts.length}</Badge>
          </h2>
          {provider.accounts.length === 0 ? (
            <p className="rounded-lg border border-dashed p-5 text-sm text-muted-foreground">
              {translate(
                'agentStudio.dataPages.subscriptions.empty',
                'No registered subscription accounts in this pool. Use the original account manager to connect.'
              )}
            </p>
          ) : (
            provider.accounts.map((account) => (
              <article
                key={account.accountId ?? 'default'}
                className="space-y-3 rounded-lg border p-4"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="break-all text-sm font-medium">
                    {account.displayLabel ??
                      account.accountId ??
                      translate(
                        'agentStudio.dataPages.subscriptions.systemDefault',
                        'System default subscription'
                      )}
                  </h3>
                  {provider.selectedAccountId === account.accountId ? (
                    <Badge>
                      {translate('agentStudio.dataPages.subscriptions.current', 'Current')}
                    </Badge>
                  ) : null}
                  {account.usedPercent === null ? <Badge variant="outline">{unknown}</Badge> : null}
                </div>
                {[
                  {
                    name: translate(
                      'agentStudio.dataPages.subscriptions.shortWindow',
                      'Short window'
                    ),
                    usage: account.usage?.session
                  },
                  {
                    name: translate(
                      'agentStudio.dataPages.subscriptions.weekWindow',
                      'Weekly window'
                    ),
                    usage: account.usage?.weekly
                  }
                ].map((window) => (
                  <div key={window.name} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span>{window.name}</span>
                      <span>
                        {account.usedPercent !== null && window.usage
                          ? `${window.usage.usedPercent}%`
                          : unknown}
                      </span>
                    </div>
                    {account.usedPercent !== null && window.usage ? (
                      <Progress aria-label={window.name} value={window.usage.usedPercent} />
                    ) : null}
                    <p className="text-xs text-muted-foreground">
                      {translate('agentStudio.dataPages.subscriptions.resets', 'Resets at')}:{' '}
                      {window.usage?.resetsAt && Number.isFinite(window.usage.resetsAt)
                        ? new Date(window.usage.resetsAt).toLocaleString(getIntlLocale())
                        : unknown}
                    </p>
                  </div>
                ))}
              </article>
            ))
          )}
        </section>
      ))}
    </div>
  )
}
