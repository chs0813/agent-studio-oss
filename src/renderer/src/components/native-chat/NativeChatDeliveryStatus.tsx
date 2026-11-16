import { useState } from 'react'
import { AlertCircle, Check, CircleHelp, Clock, Loader2 } from 'lucide-react'
import { translate } from '@/i18n/i18n'
import { cn } from '@/lib/utils'
import type {
  NativeChatDeliveryAction,
  NativeChatDeliveryReason,
  NativeChatDeliveryState,
  NativeChatMessageDelivery
} from './native-chat-message-delivery'

const STATE_COPY: Record<NativeChatDeliveryState, [string, string]> = {
  waiting: ['agentStudio.nativeQueue.delivery.waiting', 'Waiting'],
  sending: ['agentStudio.nativeQueue.delivery.sending', 'Sending…'],
  sent: ['agentStudio.nativeQueue.delivery.sent', 'Sent'],
  checking: ['agentStudio.nativeQueue.delivery.checking', 'Checking whether it was sent…'],
  failed: ['agentStudio.nativeQueue.delivery.failed', 'Not sent'],
  maybe_sent: ['agentStudio.nativeQueue.delivery.maybeSent', 'May have been sent']
}

const REASON_COPY: Record<NativeChatDeliveryReason, [string, string]> = {
  quota_exhausted: [
    'agentStudio.nativeQueue.block.quota_exhausted',
    'This account has exhausted its quota. Messages remain queued until recovery is confirmed.'
  ],
  blocked_by_failure: [
    'agentStudio.nativeQueue.delivery.reason.blockedByFailure',
    'waits for the failed message above'
  ],
  external_working: [
    'agentStudio.nativeQueue.delivery.reason.externalWorking',
    'waits for the current reply to finish'
  ],
  folder_busy: [
    'agentStudio.nativeQueue.delivery.reason.folderBusy',
    'waits for another Agent writing in the same folder'
  ],
  external_unknown: [
    'agentStudio.nativeQueue.delivery.reason.externalUnknown',
    'the last reply before the restart could not be confirmed'
  ],
  execution_failed: ['agentStudio.nativeQueue.delivery.reason.executionFailed', 'the run failed'],
  compacting: [
    'agentStudio.nativeQueue.delivery.reason.compacting',
    'compacting the long conversation first, usually a minute or two'
  ],
  not_sent: ['agentStudio.nativeQueue.delivery.reason.notSent', 'it did not reach the agent'],
  active_writer: [
    'agentStudio.nativeQueue.activeWriter',
    'This Codex session is open in another app or process. Close it there, then retry, or start a new session.'
  ],
  model_unsupported: [
    'agentStudio.nativeQueue.modelUnsupported',
    'This Grok session cannot switch models. Start a new session.'
  ],
  permission_reconnect: [
    'agentStudio.nativeQueue.permissionReconnect',
    'Tool permissions changed. This Codex session needs a new session to update its tool list. The message was not sent.'
  ],
  model_unverified: [
    'agentStudio.nativeQueue.modelUnverified',
    'The model for this Grok session could not be verified. The message was not sent. Review the original session.'
  ],
  launch_not_delivered: [
    'components.native-chat.launchPromptNotDelivered',
    'Not delivered — check the terminal'
  ],
  model_unavailable: [
    'agentStudio.nativeQueue.modelUnavailable',
    'This account’s plan does not include the selected model (it needs usage credits). Switch to another model, then resend.'
  ],
  working_folder_missing: [
    'agentStudio.nativeQueue.workingFolderMissing',
    'This Agent’s working folder no longer exists (deleted or cleaned up). Restore the folder or change the Agent’s workspace, then resend.'
  ]
}

const ACTION_COPY: Record<NativeChatDeliveryAction, [string, string]> = {
  resend: ['agentStudio.nativeQueue.delivery.resend', 'Resend'],
  edit: ['agentStudio.nativeQueue.delivery.edit', 'Edit'],
  delete: ['agentStudio.nativeQueue.delivery.delete', 'Delete'],
  continue: ['agentStudio.nativeQueue.delivery.continue', 'Send anyway'],
  steer: ['agentStudio.nativeQueue.steer', 'Steer']
}

function StateIcon({ state }: { state: NativeChatDeliveryState }): React.JSX.Element {
  const className = 'size-3 shrink-0'
  switch (state) {
    case 'sending':
    case 'checking':
      return <Loader2 className={cn(className, 'animate-spin')} />
    case 'sent':
      return <Check className={className} />
    case 'failed':
      return <AlertCircle className={className} />
    case 'maybe_sent':
      return <CircleHelp className={className} />
    case 'waiting':
      return <Clock className={className} />
  }
}

/** The one status line under a message the person sent: where it is and what they can do. */
export function NativeChatDeliveryStatus({
  delivery,
  onAction
}: {
  delivery: NativeChatMessageDelivery
  onAction?: (action: NativeChatDeliveryAction) => Promise<void>
}): React.JSX.Element {
  const [confirmResend, setConfirmResend] = useState(false)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState(false)
  const problem = delivery.state === 'failed' || delivery.state === 'maybe_sent'
  const reason = delivery.reason ? translate(...REASON_COPY[delivery.reason]) : null
  const run = (action: NativeChatDeliveryAction): void => {
    if (!onAction || busy) {
      return
    }
    if (action === 'resend' && delivery.resendRepeatsSideEffects && !confirmResend) {
      setConfirmResend(true)
      return
    }
    setConfirmResend(false)
    setBusy(true)
    setActionError(false)
    void onAction(action)
      .catch(() => setActionError(true))
      .finally(() => setBusy(false))
  }
  return (
    <div
      data-native-chat-delivery={delivery.state}
      role={problem ? 'alert' : 'status'}
      className={cn(
        'flex max-w-[85%] flex-wrap items-center justify-end gap-x-2 gap-y-0.5 text-[11px]',
        problem ? 'text-destructive/90' : 'text-muted-foreground'
      )}
    >
      <span className="flex min-w-0 items-center gap-1">
        <StateIcon state={delivery.state} />
        <span className="min-w-0 break-words">
          {translate(...STATE_COPY[delivery.state])}
          {reason ? ` · ${reason}` : null}
          {delivery.detail ? ` · ${delivery.detail}` : null}
        </span>
      </span>
      {confirmResend ? (
        <span className="text-foreground/80">
          {translate(
            'agentStudio.nativeQueue.delivery.confirmRepeat',
            'The failed run may already have made changes; resending repeats them.'
          )}
        </span>
      ) : null}
      {onAction
        ? delivery.actions.map((action) => (
            <button
              key={action}
              type="button"
              disabled={busy}
              data-native-chat-delivery-action={action}
              onClick={() => run(action)}
              className="rounded px-1 font-medium text-foreground/80 underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              {action === 'resend' && confirmResend
                ? translate('agentStudio.nativeQueue.delivery.confirmResend', 'Resend anyway')
                : translate(...ACTION_COPY[action])}
            </button>
          ))
        : null}
      {actionError ? (
        <span>
          {translate(
            'agentStudio.nativeQueue.actionFailed',
            'Queue operation failed. The original message has been retained.'
          )}
        </span>
      ) : null}
    </div>
  )
}
