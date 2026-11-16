import { requireTrustedBrowserRenderer } from './browser-renderer-trust'
import { admitNativeChatSend } from '../native-chat/native-chat-send-admission'
import {
  toNativeSessionBinding,
  type ManagedAgentLookupStore
} from '../native-chat/native-chat-session-binding'
import { ipcMain } from 'electron'
import { z } from 'zod'
import type { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'
import { describeNativeSessionPath } from '../native-session/native-session-attachment-validation'
import type { AgentType } from '../../shared/agent-status-types'
import type { NativeChatSendOptions } from '../../shared/native-chat-session-contract'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { startNativeSessionOperationSpan } from '../native-session/native-session-diagnostics'
import {
  adoptAntigravityCliConversation,
  isAntigravityCliOnlySession
} from './antigravity-cli-sessions'
import { studioDiagnosticErrorCode } from '../observability/studio-diagnostic-fields'

type NativeChatSessionRequest = NativeChatSendOptions & {
  agent: AgentType
  sessionId: string
}

type NativeChatSendRequest = NativeChatSessionRequest & {
  text: string
}

export function registerNativeChatSendHandlers(
  adapters: ReadonlyMap<string, NativeSessionAdapter>,
  store: ManagedAgentLookupStore | undefined,
  queue: Pick<
    NativeChatMessageQueue,
    | 'enqueue'
    | 'list'
    | 'cancelQueued'
    | 'steerQueued'
    | 'retryFailed'
    | 'resolveUnknown'
    | 'resolveExternalUnknown'
    | 'reviewExternalUnknown'
    | 'abortActive'
    | 'recoverQuota'
    | 'previewQuotaRecovery'
  >
): void {
  ipcMain.handle(
    'nativeChat:getAttachmentInput',
    (_event, { agent }: { agent: AgentType }) =>
      adapters.get(agent)?.attachmentInput ?? { image: 'none', file: 'none', directory: 'none' }
  )
  ipcMain.handle('nativeChat:describeAttachmentPath', (_event, { path }: { path: string }) =>
    describeNativeSessionPath(path)
  )
  ipcMain.handle('nativeChat:getQueue', (_event, args: NativeChatSessionRequest) =>
    queue.list({ hostKey: 'local', binding: toNativeSessionBinding(args) })
  )
  ipcMain.handle('nativeChat:previewQuotaRecovery', (event, args: NativeChatSessionRequest) => {
    requireTrustedBrowserRenderer(event)
    return queue.previewQuotaRecovery({ hostKey: 'local', binding: toNativeSessionBinding(args) })
  })
  ipcMain.handle(
    'nativeChat:recoverQuota',
    async (event, args: NativeChatSessionRequest & { expectedItemIds: string[] }) => {
      requireTrustedBrowserRenderer(event)
      try {
        const expectedItemIds = z
          .array(z.string().min(1).max(512))
          .max(5000)
          .parse(args.expectedItemIds)
        const recovered = await queue.recoverQuota(
          {
            hostKey: 'local',
            binding: toNativeSessionBinding(args)
          },
          expectedItemIds
        )
        return recovered ? { ok: true } : { ok: false, error: 'native_quota_not_recovered' }
      } catch (error) {
        return { ok: false, error: studioDiagnosticErrorCode(error, 'native_quota_probe_failed') }
      }
    }
  )
  for (const action of ['cancelQueued', 'retryQueued'] as const) {
    ipcMain.handle(
      `nativeChat:${action}`,
      (_event, args: NativeChatSessionRequest & { itemId: string; retryMode?: 'new_attempt' }) => {
        try {
          const scope = { hostKey: 'local' as const, binding: toNativeSessionBinding(args) }
          const item =
            action === 'cancelQueued'
              ? queue.cancelQueued(scope, args.itemId, 'operator')
              : queue.retryFailed(scope, args.itemId, args.retryMode)
          return { ok: true, queueItemId: item.id, queueStatus: item.status }
        } catch (error) {
          return {
            ok: false,
            error: studioDiagnosticErrorCode(error, 'native_chat_queue_action_failed')
          }
        }
      }
    )
  }
  ipcMain.handle(
    'nativeChat:steerQueued',
    async (_event, args: NativeChatSessionRequest & { itemId: string }) => {
      try {
        const scope = { hostKey: 'local' as const, binding: toNativeSessionBinding(args) }
        const item = await queue.steerQueued(scope, args.itemId)
        return { ok: true, queueItemId: item.id, queueStatus: item.status }
      } catch (error) {
        return {
          ok: false,
          error: studioDiagnosticErrorCode(error, 'native_chat_queue_action_failed')
        }
      }
    }
  )
  ipcMain.handle(
    'nativeChat:resolveUnknown',
    async (
      _event,
      args: NativeChatSessionRequest & {
        itemId: string
        resolution: 'completed' | 'interrupted' | 'not_sent'
      }
    ) => {
      try {
        if (
          args.resolution !== 'completed' &&
          args.resolution !== 'interrupted' &&
          args.resolution !== 'not_sent'
        ) {
          throw new Error('native_chat_queue_invalid_resolution')
        }
        const scope = { hostKey: 'local' as const, binding: toNativeSessionBinding(args) }
        const item = await queue.resolveUnknown(scope, args.itemId, args.resolution)
        return { ok: true, queueItemId: item.id, queueStatus: item.status }
      } catch (error) {
        return {
          ok: false,
          error: studioDiagnosticErrorCode(error, 'native_chat_queue_action_failed')
        }
      }
    }
  )
  ipcMain.handle('nativeChat:reviewExternalUnknown', (event, args: NativeChatSessionRequest) => {
    requireTrustedBrowserRenderer(event)
    return queue.reviewExternalUnknown({ hostKey: 'local', binding: toNativeSessionBinding(args) })
  })
  ipcMain.handle(
    'nativeChat:resolveExternalUnknown',
    async (event, args: NativeChatSessionRequest) => {
      try {
        requireTrustedBrowserRenderer(event)
        await queue.resolveExternalUnknown({
          hostKey: 'local',
          binding: toNativeSessionBinding(args)
        })
        return { ok: true }
      } catch (error) {
        return {
          ok: false,
          error: studioDiagnosticErrorCode(error, 'native_chat_queue_action_failed')
        }
      }
    }
  )
  ipcMain.handle('nativeChat:send', async (_event, args: NativeChatSendRequest) => {
    // A conversation made in Antigravity's own app or CLI is not in the ACP store yet, so a turn
    // would fail after being queued. Copy it in first; only a conversation with no database to
    // copy stays read-only.
    if (args.agent === 'antigravity' && (await isAntigravityCliOnlySession(args.sessionId))) {
      if (!(await adoptAntigravityCliConversation(args.sessionId))) {
        return { ok: false, error: 'antigravity_cli_session_read_only' }
      }
    }
    return admitNativeChatSend(
      {
        binding: toNativeSessionBinding(args),
        text: args.text,
        attachments: args.attachments,
        clientRequestId: args.clientRequestId
      },
      { adapters, store, enqueue: (input) => queue.enqueue(input) }
    )
  })
  ipcMain.handle('nativeChat:abort', async (_event, args: NativeChatSessionRequest) => {
    const binding = toNativeSessionBinding(args)
    const span = startNativeSessionOperationSpan('abort', binding)
    const adapter = adapters.get(args.agent)
    if (!adapter) {
      span.fail(`Native chat abort is not implemented for ${args.agent}`)
      return { ok: false, error: `Native chat abort is not implemented for ${args.agent}` }
    }
    try {
      await queue.abortActive({ hostKey: 'local', binding })
      span.setAttribute('outcome', 'accepted')
      span.end()
      return { ok: true }
    } catch (error) {
      span.setAttribute('outcome', 'rejected')
      span.fail(studioDiagnosticErrorCode(error, 'native_chat_abort_failed'))
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  })
}
