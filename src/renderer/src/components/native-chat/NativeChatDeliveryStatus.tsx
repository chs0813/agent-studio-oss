import { useState } from 'react'
import { AlertCircle, Check, CircleHelp, Clock, Loader2 } from 'lucide-react'
import { translate } from '@/i18n/i18n'
import { cn } from '@/lib/utils'
import type {
  NativeChatDeliveryAction,
  NativeChatDeliveryState,
  NativeChatMessageDelivery
} from './native-chat-message-delivery'
import { NATIVE_CHAT_DELIVERY_REASON_COPY } from './native-chat-delivery-reason-copy'

const STATE_COPY: Record<NativeChatDeliveryState, [string, string]> = {
  waiting: ['agentStudio.nativeQueue.delivery.waiting', 'Waiting'],
  sending: ['agentStudio.nativeQueue.delivery.sending', 'Sending…'],
  sent: ['agentStudio.nativeQueue.delivery.sent', 'Sent'],
  checking: ['agentStudio.nativeQueue.delivery.checking', 'Checking whether it was sent…'],
  failed: ['agentStudio.nativeQueue.delivery.failed', 'Not sent'],
  interrupted: ['agentStudio.nativeQueue.delivery.interrupted', 'Received · run stopped'],
  maybe_sent: ['agentStudio.nativeQueue.delivery.maybeSent', 'May have been sent']
}

const ACTION_COPY: Record<NativeChatDeliveryAction, [string, string]> = {
  resend: ['agentStudio.nativeQueue.delivery.resend', 'Resend'],
  edit: ['agentStudio.nativeQueue.delivery.edit', 'Edit'],
  delete: ['agentStudio.nativeQueue.delivery.delete', 'Delete'],
  continue: ['agentStudio.nativeQueue.delivery.continue', 'Send anyway'],
  steer: ['agentStudio.nativeQueue.steer', 'Steer'],
  follow_up: ['agentStudio.nativeQueue.delivery.followUp', 'Continue']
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
    case 'interrupted':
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
  const problem = ['failed', 'interrupted', 'maybe_sent'].includes(delivery.state)
  const reason = delivery.reason
    ? translate(...NATIVE_CHAT_DELIVERY_REASON_COPY[delivery.reason])
    : null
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
