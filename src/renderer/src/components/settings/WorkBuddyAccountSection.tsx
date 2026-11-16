import { useEffect, useState } from 'react'
import { Loader2, ShieldCheck } from 'lucide-react'
import { AgentIcon } from '@/lib/agent-catalog'
import { translate } from '@/i18n/i18n'
import { cn } from '@/lib/utils'
import { Button } from '../ui/button'
import type { WorkBuddyAccountStatus } from '../../../../shared/workbuddy-account-types'

/** Studio's own WorkBuddy sign-in: account models, credits and skills for Studio's WorkBuddy. */
export function WorkBuddyAccountSection(): React.JSX.Element {
  const [status, setStatus] = useState<WorkBuddyAccountStatus | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    const remove = window.api.workbuddyAccount.onChanged((next) => active && setStatus(next))
    void window.api.workbuddyAccount.status().then((next) => active && setStatus(next))
    return () => {
      active = false
      remove()
    }
  }, [])

  const signIn = (): void => {
    setError(null)
    void window.api.workbuddyAccount.signIn().then((result) => {
      setStatus(result.status)
      if (!result.ok && result.error !== 'workbuddy_account_login_cancelled') {
        setError(result.error)
      }
    })
  }

  const signedIn = status?.state === 'signed_in'
  return (
    <section id="accounts-workbuddy" className="space-y-4 scroll-mt-6">
      <div className="space-y-1">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <AgentIcon agent="workbuddy" size={16} />
          {translate('agentStudio.workbuddyAccount.title', 'WorkBuddy account')}
        </h3>
        <p className="text-xs text-muted-foreground">
          {translate(
            'agentStudio.workbuddyAccount.description',
            'Studio signs in to WorkBuddy on its own, separate from the WorkBuddy app, so account models, credits and skills work in Studio chats. Without it, Studio uses your Agent Gateway models.'
          )}
        </p>
      </div>
      <div
        className={cn(
          'flex items-start gap-3 rounded-lg border bg-muted/20 p-3',
          signedIn ? 'border-border/60' : 'border-border/40'
        )}
      >
        <ShieldCheck
          className={cn(
            'mt-0.5 size-4 shrink-0',
            signedIn ? 'text-foreground' : 'text-muted-foreground'
          )}
        />
        <div className="min-w-0 flex-1 space-y-1 text-xs">
          {status === null ? (
            <p className="text-muted-foreground">
              {translate('agentStudio.workbuddyAccount.loading', 'Loading…')}
            </p>
          ) : status.state === 'signed_in' ? (
            <p className="truncate font-medium">
              {status.nickname ?? translate('agentStudio.workbuddyAccount.signedIn', 'Signed in')}
            </p>
          ) : status.state === 'signing_in' ? (
            <p className="text-muted-foreground">
              {translate(
                'agentStudio.workbuddyAccount.signingIn',
                'Finish signing in on the WorkBuddy page in your browser.'
              )}
            </p>
          ) : (
            <p className="font-medium">
              {status.state === 'expired'
                ? translate(
                    'agentStudio.workbuddyAccount.expired',
                    'The sign-in expired. Sign in again.'
                  )
                : translate('agentStudio.workbuddyAccount.signedOut', 'Not signed in')}
            </p>
          )}
          {error ? <p className="text-destructive">{error}</p> : null}
        </div>
        {status?.state === 'signing_in' ? (
          <Button
            variant="outline"
            size="xs"
            className="shrink-0 gap-1"
            onClick={() => void window.api.workbuddyAccount.cancelSignIn().then(setStatus)}
          >
            <Loader2 className="size-3 animate-spin" />
            {translate('agentStudio.workbuddyAccount.cancel', 'Cancel')}
          </Button>
        ) : signedIn ? (
          <Button
            variant="outline"
            size="xs"
            className="shrink-0"
            onClick={() => void window.api.workbuddyAccount.signOut().then(setStatus)}
          >
            {translate('agentStudio.workbuddyAccount.signOut', 'Sign out')}
          </Button>
        ) : (
          <Button size="xs" className="shrink-0" disabled={status === null} onClick={signIn}>
            {translate('agentStudio.workbuddyAccount.signIn', 'Sign in')}
          </Button>
        )}
      </div>
    </section>
  )
}
