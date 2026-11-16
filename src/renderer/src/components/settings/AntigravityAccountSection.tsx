import { useEffect, useState } from 'react'
import { Loader2, ShieldCheck } from 'lucide-react'
import { AgentIcon } from '@/lib/agent-catalog'
import { translate } from '@/i18n/i18n'
import { cn } from '@/lib/utils'
import { Button } from '../ui/button'
import { AntigravityAccountList } from './AntigravityAccountList'
import type {
  AntigravityAcpActionResult,
  AntigravityAcpStatus
} from '../../../../shared/antigravity-acp-types'

/** Google's Antigravity ACP server for Studio chats: install it once, then sign in with Google. */
export function AntigravityAccountSection(): React.JSX.Element {
  const [status, setStatus] = useState<AntigravityAcpStatus | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    const remove = window.api.antigravityAcp.onChanged((next) => active && setStatus(next))
    void window.api.antigravityAcp.status().then((next) => active && setStatus(next))
    return () => {
      active = false
      remove()
    }
  }, [])

  const run = (action: () => Promise<AntigravityAcpActionResult>): void => {
    setError(null)
    void action().then((result) => {
      setStatus(result.status)
      if (!result.ok && result.error !== 'antigravity_acp_sign_in_interrupted') {
        setError(result.error)
      }
    })
  }

  const installed = status?.install === 'installed'
  const signedIn = installed && status?.auth !== null
  // Saved accounts own the login once there is one; "sign in again" would bypass them.
  const managed = (status?.accounts.length ?? 0) > 0
  return (
    <section id="accounts-antigravity" className="space-y-4 scroll-mt-6">
      <div className="space-y-1">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <AgentIcon agent="antigravity" size={16} />
          {translate('agentStudio.antigravityAccount.title', 'Antigravity')}
        </h3>
        <p className="text-xs text-muted-foreground">
          {translate(
            'agentStudio.antigravityAccount.description',
            'Studio chats with Antigravity through the ACP server Google publishes for editors. Install it once, then sign in with your Google account.'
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
          <p className={signedIn ? 'font-medium' : 'text-muted-foreground'}>
            {antigravityStatusText(status)}
          </p>
          {status ? (
            <p className="text-muted-foreground">
              {translate('agentStudio.antigravityAccount.version', 'ACP server {{version}}', {
                version: status.version
              })}
            </p>
          ) : null}
          {error ? <p className="text-destructive">{error}</p> : null}
        </div>
        {status?.signingIn ? (
          <Button
            variant="outline"
            size="xs"
            className="shrink-0 gap-1"
            onClick={() => void window.api.antigravityAcp.cancelSignIn().then(setStatus)}
          >
            <Loader2 className="size-3 animate-spin" />
            {translate('agentStudio.antigravityAccount.cancel', 'Cancel')}
          </Button>
        ) : !installed ? (
          <Button
            size="xs"
            className="shrink-0 gap-1"
            disabled={!status?.supported || status.install === 'installing'}
            onClick={() => run(window.api.antigravityAcp.install)}
          >
            {status?.install === 'installing' ? <Loader2 className="size-3 animate-spin" /> : null}
            {translate('agentStudio.antigravityAccount.install', 'Install')}
          </Button>
        ) : managed ? null : (
          <Button
            size="xs"
            variant={signedIn ? 'outline' : 'default'}
            className="shrink-0"
            onClick={() => run(window.api.antigravityAcp.signIn)}
          >
            {signedIn
              ? translate('agentStudio.antigravityAccount.signInAgain', 'Sign in again')
              : translate('agentStudio.antigravityAccount.signIn', 'Sign in with Google')}
          </Button>
        )}
      </div>
      {installed && status ? <AntigravityAccountList status={status} run={run} /> : null}
    </section>
  )
}

function antigravityStatusText(status: AntigravityAcpStatus | null): string {
  if (status === null) {
    return translate('agentStudio.antigravityAccount.loading', 'Loading…')
  }
  if (!status.supported) {
    return translate(
      'agentStudio.antigravityAccount.unsupported',
      'Google publishes no ACP server for this platform.'
    )
  }
  if (status.install === 'installing') {
    return translate('agentStudio.antigravityAccount.installing', 'Downloading and verifying…')
  }
  if (status.install === 'missing') {
    return translate('agentStudio.antigravityAccount.notInstalled', 'Not installed')
  }
  if (status.signingIn) {
    return translate(
      'agentStudio.antigravityAccount.signingIn',
      'Finish signing in on the Google page in your browser.'
    )
  }
  const active = status.accounts.find((account) => account.active)
  if (active) {
    return translate('agentStudio.antigravityAccount.signedInAs', 'Signed in as {{email}}', {
      email: active.email
    })
  }
  if (status.auth === 'oauth-personal' || status.auth === 'oauth-business') {
    return translate('agentStudio.antigravityAccount.signedInGoogle', 'Signed in with Google')
  }
  if (status.auth) {
    return translate('agentStudio.antigravityAccount.signedInOther', 'Signed in ({{method}})', {
      method: status.auth
    })
  }
  return translate('agentStudio.antigravityAccount.signedOut', 'Not signed in')
}
