import { useState } from 'react'
import { NativeDirectMessageLabel } from './NativeDirectMessageLabel'
import { studioDirectMessageVisibleText } from '../../../../shared/studio-direct-message'
import { CornerDownRight, CornerUpRight, MoreHorizontal, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { translate } from '@/i18n/i18n'
import type {
  NativeChatDeliveryAction,
  NativeChatQueuedEntry
} from './native-chat-message-delivery'
import type { NativeChatDeliveryActionHandler } from './use-native-chat-message-delivery'

const REASON_COPY: Partial<Record<string, [string, string]>> = {
  blocked_by_failure: [
    'agentStudio.nativeQueue.delivery.reason.blockedByFailure',
    'waits for the failed message above'
  ],
  folder_busy: [
    'agentStudio.nativeQueue.delivery.reason.folderBusy',
    'waits for another Agent writing in the same folder'
  ],
  external_unknown: [
    'agentStudio.nativeQueue.delivery.reason.externalUnknown',
    'the last reply before the restart could not be confirmed'
  ]
}

/**
 * Messages sent while the agent was busy wait here, above the composer, until their turn.
 * "Steer" sends one now: it goes first and the reply in progress stops.
 */
export function NativeChatQueuedMessages({
  entries,
  onAction
}: {
  entries: readonly NativeChatQueuedEntry[]
  onAction: NativeChatDeliveryActionHandler
}): React.JSX.Element | null {
  const [busyId, setBusyId] = useState<string | null>(null)
  const [failedId, setFailedId] = useState<string | null>(null)
  if (entries.length === 0) {
    return null
  }
  const run = (id: string, action: NativeChatDeliveryAction): void => {
    if (busyId) {
      return
    }
    setBusyId(id)
    setFailedId(null)
    void onAction(id, action)
      .catch(() => setFailedId(id))
      .finally(() => setBusyId(null))
  }
  return (
    <div
      data-native-chat-queued-messages
      className="scrollbar-sleek mx-3 -mb-px flex max-h-40 flex-col overflow-y-auto rounded-t-lg border border-b-0 border-border bg-muted/30"
    >
      {entries.map((entry) => {
        const { actions, reason } = entry.delivery
        const reasonCopy = reason ? REASON_COPY[reason] : undefined
        const busy = busyId === entry.id
        const menuActions = actions.filter((action) => action === 'edit' || action === 'continue')
        const label =
          studioDirectMessageVisibleText(entry.text, entry.delivery.origin).trim() ||
          translate('agentStudio.nativeQueue.imageOnly', '{{count}} image(s)', {
            count: entry.imageCount
          })
        return (
          <div
            key={entry.id}
            data-native-chat-queued-item={entry.id}
            className="flex min-h-9 items-center gap-2 border-b border-border/60 px-3 py-1 text-sm last:border-b-0"
          >
            <CornerDownRight className="size-3.5 shrink-0 text-muted-foreground" />
            {entry.delivery.origin ? (
              <NativeDirectMessageLabel origin={entry.delivery.origin} />
            ) : null}
            <span className="min-w-0 flex-1 truncate" title={entry.text}>
              {label}
            </span>
            {reasonCopy ? (
              <span className="shrink-0 text-xs text-muted-foreground">
                {translate(...reasonCopy)}
              </span>
            ) : null}
            {failedId === entry.id ? (
              <span role="alert" className="shrink-0 text-xs text-destructive">
                {translate(
                  'agentStudio.nativeQueue.actionFailed',
                  'Queue operation failed. The original message has been retained.'
                )}
              </span>
            ) : null}
            {actions.includes('steer') ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                data-native-chat-queued-action="steer"
                title={translate(
                  'agentStudio.nativeQueue.steerHint',
                  'Send now: stops the current reply and sends this message next'
                )}
                className="h-7 shrink-0 gap-1 px-2 text-muted-foreground hover:text-foreground"
                onClick={() => run(entry.id, 'steer')}
              >
                <CornerUpRight className="size-3.5" />
                {translate('agentStudio.nativeQueue.steer', 'Steer')}
              </Button>
            ) : null}
            {actions.includes('delete') ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={busy}
                data-native-chat-queued-action="delete"
                aria-label={translate('agentStudio.nativeQueue.delivery.delete', 'Delete')}
                className="shrink-0 text-muted-foreground hover:text-foreground"
                onClick={() => run(entry.id, 'delete')}
              >
                <Trash2 className="size-3.5" />
              </Button>
            ) : null}
            {menuActions.length > 0 ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={busy}
                    aria-label={translate('agentStudio.nativeQueue.more', 'More actions')}
                    className="shrink-0 text-muted-foreground hover:text-foreground"
                  >
                    <MoreHorizontal className="size-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {menuActions.map((action) => (
                    <DropdownMenuItem key={action} onSelect={() => run(entry.id, action)}>
                      {action === 'edit'
                        ? translate('agentStudio.nativeQueue.delivery.edit', 'Edit')
                        : translate('agentStudio.nativeQueue.delivery.continue', 'Send anyway')}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
