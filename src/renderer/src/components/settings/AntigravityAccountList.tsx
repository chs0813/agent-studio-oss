import { Check, Loader2, Plus, Trash2 } from 'lucide-react'
import { translate } from '@/i18n/i18n'
import { cn } from '@/lib/utils'
import { Button } from '../ui/button'
import type {
  AntigravityAcpActionResult,
  AntigravityAcpStatus
} from '../../../../shared/antigravity-acp-types'

type Props = {
  status: AntigravityAcpStatus
  run: (action: () => Promise<AntigravityAcpActionResult>) => void
}

/** Saved Google accounts for Antigravity: switch restarts only Antigravity, never Studio. */
export function AntigravityAccountList({ status, run }: Props): React.JSX.Element {
  const busy = status.signingIn
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {translate(
            'agentStudio.antigravityAccount.accountsHint',
            'Save several Google accounts and switch with one click. Antigravity restarts on its own; open chats keep their history.'
          )}
        </p>
        <Button
          size="xs"
          variant="outline"
          className="shrink-0 gap-1"
          disabled={busy}
          onClick={() => run(window.api.antigravityAcp.addAccount)}
        >
          {status.addingAccount ? (
            <Loader2 className="size-3 animate-spin" />
          ) : (
            <Plus className="size-3" />
          )}
          {translate('agentStudio.antigravityAccount.addAccount', 'Add account')}
        </Button>
      </div>
      {status.accounts.length > 0 ? (
        <ul className="divide-y divide-border/40 rounded-lg border border-border/60">
          {status.accounts.map((account) => (
            <li key={account.id} className="flex items-center gap-2 px-3 py-2 text-xs">
              <span className={cn('min-w-0 flex-1 truncate', account.active && 'font-medium')}>
                {account.email}
              </span>
              {account.active ? (
                <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
                  <Check className="size-3" />
                  {translate('agentStudio.antigravityAccount.current', 'Current')}
                </span>
              ) : (
                <Button
                  size="xs"
                  variant="outline"
                  className="shrink-0"
                  disabled={busy}
                  onClick={() => run(() => window.api.antigravityAcp.switchAccount(account.id))}
                >
                  {translate('agentStudio.antigravityAccount.switch', 'Switch')}
                </Button>
              )}
              <Button
                size="icon-xs"
                variant="ghost"
                className="shrink-0 text-muted-foreground"
                disabled={busy}
                aria-label={translate('agentStudio.antigravityAccount.remove', 'Remove')}
                title={translate('agentStudio.antigravityAccount.remove', 'Remove')}
                onClick={() => run(() => window.api.antigravityAcp.removeAccount(account.id))}
              >
                <Trash2 className="size-3" />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
