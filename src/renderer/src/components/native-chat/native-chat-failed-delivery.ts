// What a failed queue item tells the person: whether the agent ever got it, why it stopped,
// and what they can do next.

import type { NativeChatQueueItem } from '../../../../shared/native-chat-message-queue'
import type {
  NativeChatDeliveryReason,
  NativeChatMessageDelivery
} from './native-chat-message-delivery'

const ERROR_REASONS: Record<string, NativeChatDeliveryReason> = {
  codex_session_active_writer: 'active_writer',
  grok_model_switch_unsupported: 'model_unsupported',
  native_tool_reconnect_required: 'permission_reconnect',
  grok_model_binding_unverifiable: 'model_unverified',
  native_working_folder_missing: 'working_folder_missing',
  provider_auth_failed: 'provider_auth_failed'
}

/**
 * Provider texts that arrive as free text, not codes. Why a pattern: Claude reports a model the
 * account's plan does not include (such as Fable needing usage credits) only in its error text.
 */
export function nativeChatProviderTextReason(text: string): NativeChatDeliveryReason | undefined {
  return /usage credits|not available on your plan|does not have access to (this )?model/i.test(
    text
  )
    ? 'model_unavailable'
    : undefined
}

/** Errors a plain resend cannot fix; the person edits, deletes or starts a new session. */
const NOT_RESENDABLE = new Set([
  'grok_model_switch_unsupported',
  'grok_model_binding_unverifiable',
  'native_tool_reconnect_required'
])

/**
 * `received`: the agent's own history carries the prompt, whatever the queue recorded. A
 * provider can write the prompt and then refuse the turn (Claude's usage limit does), so the
 * recipient has it even when the send was booked as "not sent"; resending would repeat it.
 */
export function failedQueueItemDelivery(
  item: NativeChatQueueItem,
  received: boolean
): NativeChatMessageDelivery {
  const itemId = item.id
  const code = item.errorCode ?? ''
  const executed =
    received || item.failureKind === 'execution' || (!item.failureKind && !!item.turnId)
  if (code === 'quota_exhausted') {
    // Received: carry on in the same session once the limit resets. Not received: the
    // provider's usage limit stopped it; resending after the reset is the person's call.
    return executed
      ? {
          state: 'interrupted',
          reason: 'quota_stopped',
          actions: ['follow_up', 'delete'],
          itemId
        }
      : {
          state: 'failed',
          reason: 'quota_exhausted',
          actions: ['resend', 'edit', 'delete'],
          itemId
        }
  }
  const known =
    ERROR_REASONS[code] ??
    nativeChatProviderTextReason(code) ??
    (item.errorDetail ? nativeChatProviderTextReason(item.errorDetail) : undefined)
  const reason = known ?? (executed ? 'execution_failed' : 'not_sent')
  const detail = known ? undefined : (item.errorDetail ?? (code || undefined))
  if (executed) {
    // Received and partly done: carrying on in the same session is the usual next step; a
    // resend starts the whole request over and repeats what already ran.
    return {
      state: 'interrupted',
      reason,
      ...(detail ? { detail } : {}),
      actions: NOT_RESENDABLE.has(code)
        ? ['follow_up', 'delete']
        : ['follow_up', 'resend', 'delete'],
      resendRepeatsSideEffects: true,
      itemId
    }
  }
  return {
    state: 'failed',
    reason,
    ...(detail ? { detail } : {}),
    actions: NOT_RESENDABLE.has(code) ? ['edit', 'delete'] : ['resend', 'edit', 'delete'],
    itemId
  }
}
