import { registerNativeChatControlHandlers } from './native-chat-control-handlers'
import { ipcMain, type IpcMainEvent } from 'electron'
import type { ArtifactRef } from '../../shared/agent-studio/collaboration-kernel-types'
import { hermesProfileFromTranscriptPath } from '../../shared/hermes-profile-identity'
import type {
  NativeChatContextCompaction,
  NativeChatContextUsage
} from '../../shared/native-chat-context-usage'
import type {
  AgentType,
  NativeChatMessage,
  NativeChatTurnLifecycle
} from '../../shared/native-chat-types'
import { acquireNativeChatMessageQueue } from '../native-chat/native-chat-message-queue-runtime'
import { clearNativeChatTranscriptCache } from '../native-chat/transcript-read-cache'
import {
  subscribeNativeChatTranscript,
  type NativeChatTranscriptSubscription,
  type SubscribeNativeChatTranscriptArgs
} from '../native-chat/transcript-watch'
import { managedCodexSessionLifecycle } from '../native-session/managed-codex-session-lifecycle'
import { recordNativeSessionEvent } from '../native-session/native-session-diagnostics'
import type { OpenClawCreatedSessionStore } from '../native-session/openclaw-created-session-persist'
import { studioDiagnosticErrorCode } from '../observability/studio-diagnostic-fields'
import { createNativeChatSession } from './native-chat-create-session'
import { readNativeChatSession, type NativeChatReadSessionArgs } from './native-chat-read-session'
import { registerNativeChatSendHandlers } from './native-chat-send-handlers'
import {
  bindOpenClawCreatedSessionStore,
  broadcastNativeChatControlsChanged,
  replayNativeChatActiveTurn,
  nativeSessionAdapters,
  nativeActiveTurns,
  nativeSessionSubscriptions
} from './native-chat-session-adapters'
import type { LiveSubscription } from './native-chat-subscription-registry'
import { NativeChatControlsSnapshotCache } from '../native-chat/native-chat-controls-snapshot-cache'
import { join } from 'node:path'
import { compactArchiveBeforeOffset } from '../../shared/native-chat-compact-boundary'
import { getOrcaUserDataPath } from '../codex/codex-home-paths'
import {
  beginPendingSubscription,
  liveSubscriptions,
  registerSenderCleanup,
  takePendingSubscription,
  teardownSubscription
} from './native-chat-subscription-registry'

// Re-export so existing test imports of `clearNativeChatTranscriptCache` from
// this module keep working after the cache moved to transcript-read-cache.ts.
export { clearNativeChatTranscriptCache }

export type { NativeChatReadSessionArgs } from './native-chat-read-session'

// Why: render and parse only the recent window so long transcripts do not stall
// either the main process or the message list. Pagination raises this limit.
const DESKTOP_READ_WINDOW = 300

export type NativeChatSubscribeArgs = {
  /** Renderer-minted id, unique per webContents, echoed back on every emit so
   *  the renderer can route appends to the right hook instance. */
  subscriptionId: string
  agent: AgentType
  sessionId: string
  /** Authoritative transcript path from the agent hook (providerSession). */
  transcriptPath?: string
  cwd?: string
  managedAgentId?: string
  limit?: number
}

export type NativeChatAppendedPayload = {
  subscriptionId: string
  frame:
    | {
        type: 'snapshot'
        messages: NativeChatMessage[]
        hasMore: boolean
        beforeOffset?: number
        error?: string
        lifecycle?: NativeChatTurnLifecycle
        /** No transcript exists behind this window yet — render it, but do not
         *  treat it as a settled read of the session's history. */
        pending?: boolean
      }
    | {
        type: 'replacement'
        messages: NativeChatMessage[]
        hasMore: boolean
        beforeOffset?: number
        lifecycle?: NativeChatTurnLifecycle
      }
    | {
        type: 'appended'
        messages: NativeChatMessage[]
        lifecycle?: NativeChatTurnLifecycle
      }
    | {
        type: 'event'
        contextUsage?: NativeChatContextUsage
        contextCompaction?: NativeChatContextCompaction
        messages?: NativeChatMessage[]
        message?: NativeChatMessage
        artifactRefs?: ArtifactRef[]
        lifecycle?: NativeChatTurnLifecycle
        error?: string
      }
}

async function handleSubscribe(event: IpcMainEvent, args: NativeChatSubscribeArgs): Promise<void> {
  const sender = event.sender
  if (sender.isDestroyed()) {
    return
  }
  const { subscriptionId, agent, sessionId, transcriptPath, cwd } = args
  const binding = {
    agent,
    sessionId,
    ...(cwd ? { cwd } : {}),
    ...(args.managedAgentId ? { managedAgentId: args.managedAgentId } : {}),
    ...(agent === 'hermes'
      ? { agentInstanceId: hermesProfileFromTranscriptPath(transcriptPath) }
      : {}),
    ...(transcriptPath ? { transcriptPath } : {})
  }
  const limit = args.limit && args.limit > 0 ? Math.floor(args.limit) : DESKTOP_READ_WINDOW
  // Replace any prior subscription under the same id (session change/resubscribe).
  const pending = beginPendingSubscription(sender.id, subscriptionId)
  const nativeSubscriptions = nativeSessionSubscriptions.get(sender.id) ?? new Map()
  nativeSubscriptions.set(subscriptionId, binding)
  nativeSessionSubscriptions.set(sender.id, nativeSubscriptions)
  registerSenderCleanup(sender)

  const replayActiveTurn = () => replayNativeChatActiveTurn(sender, subscriptionId, binding)
  const context = nativeSessionAdapters.get(agent)?.getContext?.(binding)
  if (context?.contextUsage || context?.contextCompaction) {
    const payload: NativeChatAppendedPayload = {
      subscriptionId,
      frame: { type: 'event', ...context }
    }
    sender.send('nativeChat:appended', payload)
  }
  if ((agent === 'claude' && cwd) || agent === 'openclaw') {
    void nativeSessionAdapters
      .get(agent)
      ?.requestContextSnapshot?.(binding)
      .catch((error) => {
        recordNativeSessionEvent({
          binding,
          error: studioDiagnosticErrorCode(error, 'native_context_refresh_failed')
        })
      })
  }

  // Provider-owned history and live updates use the adapter; this subscription only routes events.
  if (nativeSessionAdapters.get(agent)?.historySource === 'adapter') {
    takePendingSubscription(sender.id, subscriptionId, pending)
    replayActiveTurn()
    if (agent === 'openclaw' && !context?.contextUsage) {
      // ACP session/load supplies current-window telemetry even when SQLite already owns history.
      void nativeSessionAdapters
        .get(agent)
        ?.resume(binding)
        .catch((error) => {
          recordNativeSessionEvent({
            binding,
            error: studioDiagnosticErrorCode(error, 'openclaw_context_refresh_failed')
          })
        })
    }
    return
  }

  const subscribeArgs: SubscribeNativeChatTranscriptArgs = {
    agent,
    sessionId,
    transcriptPath,
    initialLimit: limit,
    onTranscriptPending: () => {
      if (sender.isDestroyed()) {
        return
      }
      // `pending` marks a window with no transcript behind it yet; clients that
      // don't know the flag still stop spinning on the empty snapshot.
      const payload: NativeChatAppendedPayload = {
        subscriptionId,
        frame: { type: 'snapshot', messages: [], hasMore: false, pending: true }
      }
      sender.send('nativeChat:appended', payload)
    },
    onInitialSnapshot: (messages, hasMore, beforeOffset, error, lifecycle) => {
      if (sender.isDestroyed()) {
        return
      }
      // Forward an initial-drain error so a watching client's first frame carries it
      // instead of stranding the view at 'loading' when the read keeps throwing.
      const archiveOffset = compactArchiveBeforeOffset(messages, hasMore, beforeOffset)
      const payload: NativeChatAppendedPayload = {
        subscriptionId,
        frame: {
          type: 'snapshot',
          messages,
          hasMore,
          ...(archiveOffset !== null ? { beforeOffset: archiveOffset } : {}),
          ...(error ? { error } : {}),
          ...(lifecycle ? { lifecycle } : {})
        }
      }
      sender.send('nativeChat:appended', payload)
      replayActiveTurn()
    },
    onReplace: (messages, hasMore, beforeOffset, lifecycle) => {
      if (sender.isDestroyed()) {
        return
      }
      const archiveOffset = compactArchiveBeforeOffset(messages, hasMore, beforeOffset)
      sender.send('nativeChat:appended', {
        subscriptionId,
        frame: {
          type: 'replacement',
          messages,
          hasMore,
          ...(archiveOffset !== null ? { beforeOffset: archiveOffset } : {}),
          ...(lifecycle ? { lifecycle } : {})
        }
      } satisfies NativeChatAppendedPayload)
    },
    onAppend: (messages, lifecycle) => {
      if (sender.isDestroyed()) {
        return
      }
      const payload: NativeChatAppendedPayload = {
        subscriptionId,
        frame: {
          type: 'appended',
          messages,
          ...(lifecycle ? { lifecycle } : {})
        }
      }
      sender.send('nativeChat:appended', payload)
    }
  }
  let subscription: NativeChatTranscriptSubscription
  try {
    subscription = await subscribeNativeChatTranscript(subscribeArgs, pending.controller.signal)
  } catch {
    takePendingSubscription(sender.id, subscriptionId, pending)
    nativeSubscriptions.delete(subscriptionId)
    if (nativeSubscriptions.size === 0) {
      nativeSessionSubscriptions.delete(sender.id)
    }
    return
  }

  // Why: unmount, destruction, or a newer same-id subscribe can invalidate setup
  // while path resolution is pending; only the owning generation may publish its watcher.
  const stillCurrent = takePendingSubscription(sender.id, subscriptionId, pending)
  if (sender.isDestroyed() || !stillCurrent) {
    subscription.unsubscribe()
    return
  }
  const bySubId = liveSubscriptions.get(sender.id) ?? new Map<string, LiveSubscription>()
  // A concurrent subscribe with the same id beat us here; honor the latest.
  const existing = bySubId.get(subscriptionId)
  if (existing) {
    existing.subscription.unsubscribe()
  }
  bySubId.set(subscriptionId, { subscription })
  liveSubscriptions.set(sender.id, bySubId)
  if (!subscription.watching && !sender.isDestroyed()) {
    const payload: NativeChatAppendedPayload = {
      subscriptionId,
      frame: {
        type: 'snapshot',
        messages: [],
        hasMore: false,
        error: 'Transcript unavailable'
      }
    }
    sender.send('nativeChat:appended', payload)
  }
}

export function registerNativeChatHandlers(store?: OpenClawCreatedSessionStore) {
  const queue = acquireNativeChatMessageQueue(nativeSessionAdapters)
  managedCodexSessionLifecycle.bindStore(store ?? null)
  if (store) {
    bindOpenClawCreatedSessionStore(store)
  }
  ipcMain.handle('nativeChat:readSession', (_event, args: NativeChatReadSessionArgs) =>
    readNativeChatSession(args, nativeSessionAdapters, queue)
  )
  ipcMain.on('nativeChat:subscribe', (event, args: NativeChatSubscribeArgs) => {
    void handleSubscribe(event, args).catch((error) => {
      teardownSubscription(event.sender.id, args.subscriptionId)
      if (!event.sender.isDestroyed()) {
        event.sender.send('nativeChat:appended', {
          subscriptionId: args.subscriptionId,
          frame: {
            type: 'snapshot',
            messages: [],
            hasMore: false,
            error: studioDiagnosticErrorCode(error, 'native_subscription_failed')
          }
        } satisfies NativeChatAppendedPayload)
      }
    })
  })
  ipcMain.on('nativeChat:unsubscribe', (event, args: { subscriptionId: string }) => {
    teardownSubscription(event.sender.id, args.subscriptionId)
  })
  ipcMain.handle('nativeChat:createSession', (_event, args: unknown) =>
    createNativeChatSession(args, nativeSessionAdapters, store)
  )
  registerNativeChatSendHandlers(nativeSessionAdapters, store, queue)
  registerNativeChatControlHandlers(
    nativeSessionAdapters,
    new NativeChatControlsSnapshotCache(
      () => join(getOrcaUserDataPath(), 'native-chat-controls-cache.json'),
      broadcastNativeChatControlsChanged
    ),
    (binding) => Boolean(nativeActiveTurns.active(binding))
  )
  return queue
}

export {
  _getNativeChatPendingSubscriptionCountForTest,
  _getNativeChatSenderCleanupCountForTest,
  clearNativeChatSubscriptions
} from './native-chat-subscription-registry'
