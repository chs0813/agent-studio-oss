import type { NativeChatDeliveryReason } from './native-chat-message-delivery'

/** Why a message is waiting or was not sent: one wording for the bubble status line and the
 *  queued strip above the composer, so a held message never looks silently stuck. */
export const NATIVE_CHAT_DELIVERY_REASON_COPY: Record<NativeChatDeliveryReason, [string, string]> =
  {
    quota_exhausted: [
      'agentStudio.nativeQueue.delivery.reason.quotaExhausted',
      'the usage limit was reached; resend after it resets'
    ],
    provider_auth_failed: [
      'agentStudio.nativeQueue.delivery.reason.providerAuthFailed',
      "the account's sign-in expired; sign in again or switch account, then resend"
    ],
    blocked_by_failure: [
      'agentStudio.nativeQueue.delivery.reason.blockedByFailure',
      'waits for the failed message above'
    ],
    wake_reserve: [
      'agentStudio.nativeQueue.delivery.reason.wakeReserve',
      'automatic turns paused (usage above 85% or the 15-minute wake limit); sends on its own later, Stop & send sends it now'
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
    execution_failed: [
      'agentStudio.nativeQueue.delivery.reason.executionFailed',
      'task not finished'
    ],
    quota_stopped: [
      'agentStudio.nativeQueue.delivery.reason.quotaStopped',
      'usage limit reached before it finished; press Continue after it resets'
    ],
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
