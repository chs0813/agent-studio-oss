import { randomUUID } from 'node:crypto'
import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import type { NativeChatSendOptions } from '../../shared/native-chat-session-contract'
import type {
  NativeChatQueueItem,
  NativeChatQueueStatus
} from '../../shared/native-chat-message-queue'
import type { NativeChatQueueEnqueueInput } from './native-chat-message-queue-identity'
import type { ManagedAgentLookupStore } from './native-chat-session-binding'
import { validateNativeSessionAttachments } from '../native-session/native-session-attachment-validation'
import { startNativeSessionOperationSpan } from '../native-session/native-session-diagnostics'
import { managedCodexSessionLifecycle } from '../native-session/managed-codex-session-lifecycle'
import {
  studioDiagnosticErrorCode,
  studioDiagnosticRef
} from '../observability/studio-diagnostic-fields'

export type NativeChatAdmissionResult =
  | { ok: true; queueItemId: string; queueStatus: NativeChatQueueStatus }
  | { ok: false; error: string }

/** Shared UI/automation admission. The caller supplies its native queue enqueue policy. */
export async function admitNativeChatSend(
  request: {
    binding: NativeSessionBinding
    text: string
    clientRequestId?: string
    attachments?: NativeChatSendOptions['attachments']
    /** Only the chat's own send box: the person typed this message here. */
    operatorSent?: true
  },
  deps: {
    adapters: ReadonlyMap<string, NativeSessionAdapter>
    store?: ManagedAgentLookupStore
    /** Main-owned workflow admission already verified this exact frozen binding. */
    frozenTaskBinding?: true
    enqueue(input: NativeChatQueueEnqueueInput): NativeChatQueueItem
  }
): Promise<NativeChatAdmissionResult> {
  const { binding } = request
  const span = startNativeSessionOperationSpan('send', binding)
  const adapter = deps.adapters.get(binding.agent)
  if (!adapter) {
    span.fail(`Native chat send is not implemented for ${binding.agent}`)
    return { ok: false, error: `Native chat send is not implemented for ${binding.agent}` }
  }
  try {
    const managed = binding.managedAgentId
      ? deps.store
          ?.getManagedAgentInstances?.()
          .find((entry) => entry.id === binding.managedAgentId)
      : undefined
    if (managed?.disabled) {
      throw new Error('managed_agent_disabled')
    }
    if (binding.agent === 'codex' && binding.managedAgentId && !deps.frozenTaskBinding) {
      if (managed?.system === 'codex' && managed.providerSessionLifecycle !== 'durable') {
        if (managed.providerSession?.id !== binding.sessionId) {
          throw new Error('managed_codex_session_rebound_retry')
        }
        const sessionId = await managedCodexSessionLifecycle.prepare(
          binding.managedAgentId,
          adapter
        )
        if (sessionId !== binding.sessionId) {
          throw new Error('managed_codex_session_rebound_retry')
        }
      }
    }
    const attachments = await validateNativeSessionAttachments(request.attachments)
    const item = deps.enqueue({
      hostKey: 'local',
      binding:
        binding.workspaceId || !managed?.workspaceId
          ? binding
          : { ...binding, workspaceId: managed.workspaceId },
      text: request.text,
      attachments,
      idempotencyKey: request.clientRequestId ?? randomUUID(),
      ...(request.operatorSent ? { operatorSent: true as const } : {})
    })
    span.setAttribute('queue_ref', studioDiagnosticRef(item.id))
    span.setAttribute('outcome', 'queued')
    span.end()
    return { ok: true, queueItemId: item.id, queueStatus: item.status }
  } catch (error) {
    span.setAttribute('outcome', 'rejected')
    span.fail(studioDiagnosticErrorCode(error, 'native_chat_send_failed'))
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}
