import { nativeChatQueuePrompt } from '../../shared/native-chat-message-queue'
import { drainNativeChatQueue } from './native-chat-queue-drain'
import { prepareStudioSessionModel } from '../studio-staffing/studio-session-model-policy'
import { nativeQueueRequestOrigin } from './native-chat-message-queue-attempt'
import type { NativeQuotaIdentity } from '../../shared/native-session-adapter-types'
import { findNativeQuotaHold } from './native-chat-quota-preview'
import { AcpRequestError } from '../native-session/acp-json-rpc-connection'
import * as queue from './native-chat-queue-receipt-selection'
import { subscribeNativeSessionEvents } from '../native-session/native-session-adapter-registry'
import type {
  NativeChatQueueItem,
  NativeChatQueueScope
} from '../../shared/native-chat-message-queue'
import type { NativeSessionAttachment } from '../../shared/native-session-attachments'
import {
  acceptNativeChatQueueEvent,
  recordNativeChatQueuePreparation,
  recordNativeChatQueueStatus,
  recordNativeChatExternalLifecycle
} from './native-chat-queue-event-observation'
import type {
  NativeSessionAdapter,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import {
  studioDiagnosticErrorCode,
  studioDiagnosticRef
} from '../observability/studio-diagnostic-fields'
import { startNativeSessionOperationSpan } from '../native-session/native-session-diagnostics'
import { nativeChatQueueErrorCode } from './native-chat-message-queue-identity'
import { assertWorkingFolder } from './native-chat-working-folder'
import type { NativeChatMessageQueueStore } from './native-chat-message-queue-store'
import { nativeChatQueueScopeKey } from './native-chat-message-queue-store'
import { NativeChatFolderWaiters } from './native-chat-folder-lock'
import { prepareNativeNotificationContext } from './native-chat-notification-context'

const activeStatuses = new Set(['dispatching', 'submitted', 'working'])

type DispatcherDependencies = {
  store: NativeChatMessageQueueStore
  adapters: ReadonlyMap<string, NativeSessionAdapter>
  now: () => Date
  validateAttachments: (input: unknown) => Promise<NativeSessionAttachment[]>
  onChange: (scope: NativeChatQueueScope) => void
  /** Whether a chat's working folder exists; the host checks the disk, tests may omit it. */
  workingFolderExists?: (path: string) => Promise<boolean>
}

export class NativeChatMessageQueueDispatcher {
  private readonly drains = new Map<string, Promise<void>>()
  private readonly drainRequested = new Set<string>()
  readonly folderWaiters = new NativeChatFolderWaiters()
  private readonly earlyLifecycles = new Map<string, Map<string, NativeSessionEvent>>()
  private readonly removeAdapterListeners: () => void
  private closed = false

  constructor(private readonly deps: DispatcherDependencies) {
    this.removeAdapterListeners = subscribeNativeSessionEvents(deps.adapters, (event) =>
      this.acceptEvent(event)
    )
  }

  requestDrain(scopeKey: string): void {
    if (this.closed) {
      return
    }
    if (this.drains.has(scopeKey)) {
      this.drainRequested.add(scopeKey)
      return
    }
    const drain = Promise.resolve()
      .then(() => this.drain(scopeKey))
      .finally(() => {
        this.drains.delete(scopeKey)
        if (this.drainRequested.delete(scopeKey)) {
          this.requestDrain(scopeKey)
        }
      })
    this.drains.set(scopeKey, drain)
  }

  close(): void {
    if (this.closed) {
      return
    }
    this.closed = true
    this.removeAdapterListeners()
    this.earlyLifecycles.clear()
  }

  private acceptEvent(event: NativeSessionEvent): void {
    if (this.closed) {
      return
    }
    acceptNativeChatQueueEvent(event, {
      ...this.deps,
      earlyLifecycles: this.earlyLifecycles,
      acceptExternalLifecycle: (scope, lifecycle) => this.acceptExternalLifecycle(scope, lifecycle),
      requestDrain: (scopeKey) => this.requestDrain(scopeKey)
    })
  }

  private acceptExternalLifecycle(scope: NativeChatQueueScope, event: NativeSessionEvent): void {
    const state = recordNativeChatExternalLifecycle(
      this.deps.store,
      scope,
      event.lifecycle!,
      this.deps.now().toISOString()
    )
    if (state === 'ignored') {
      return
    }
    if (state === 'idle') {
      this.requestDrain(nativeChatQueueScopeKey(scope))
    }
    this.deps.onChange(scope)
  }

  private drain(scopeKey: string): Promise<void> {
    return drainNativeChatQueue(scopeKey, {
      ...this.deps,
      folderWaiters: this.folderWaiters,
      isClosed: () => this.closed,
      requestDrain: (key) => this.requestDrain(key),
      dispatch: (item) => this.dispatch(item)
    })
  }

  private async dispatch(item: NativeChatQueueItem): Promise<void> {
    const span = startNativeSessionOperationSpan('send', item.binding)
    span.setAttribute('queue_ref', studioDiagnosticRef(item.id))
    let phase = 'adapter_lookup'
    span.setAttribute('phase', phase)
    const adapter = this.deps.adapters.get(item.binding.agent)
    if (!adapter) {
      const errorCode = 'native_chat_queue_provider_unavailable'
      recordNativeChatQueueStatus(
        this.deps,
        { ...item, errorCode, failureKind: 'not_sent' },
        'failed'
      )
      span.setAttribute('outcome', 'rejected')
      span.setAttribute('error_code', errorCode)
      span.fail(errorCode)
      return
    }
    let current = recordNativeChatQueueStatus(this.deps, item, 'dispatching')
    current = prepareNativeNotificationContext(this.deps.store, current)
    item = current
    let crossedSendGate = false
    let providerCallStarted = false
    try {
      phase = 'attachment_validation'
      span.setAttribute('phase', phase)
      const attachments = await this.deps.validateAttachments(item.attachments)
      if (
        attachments.some(
          ({ kind }) => !adapter.attachmentInput || adapter.attachmentInput[kind] === 'none'
        )
      ) {
        throw new Error('native_chat_attachment_provider_unsupported')
      }
      await assertWorkingFolder(item.binding.cwd, this.deps.workingFolderExists)
      phase = 'lifecycle_check'
      span.setAttribute('phase', phase)
      if (this.closed || this.deps.store.get(item.id)?.status === 'cancelled') {
        span.setAttribute('outcome', 'stopped_before_send')
        span.end()
        return
      }
      const earlyBeforeSend = this.earlyLifecycles.get(nativeChatQueueScopeKey(item))
      if (earlyBeforeSend?.size) {
        for (const event of earlyBeforeSend.values()) {
          this.acceptExternalLifecycle(item, event)
        }
        recordNativeChatQueueStatus(this.deps, current, 'queued')
        this.requestDrain(nativeChatQueueScopeKey(item))
        span.setAttribute('outcome', 'deferred')
        span.end()
        return
      }
      const beforeSend = (identity?: NativeQuotaIdentity) => {
        if (crossedSendGate) {
          return
        }
        if (this.closed || this.deps.store.get(item.id)?.status !== 'dispatching') {
          throw new Error('native_chat_queue_submission_cancelled')
        }
        if (identity && findNativeQuotaHold(this.deps.store, identity)) {
          this.deps.store.put({ ...current, quotaIdentity: identity })
          throw new Error('native_chat_quota_paused')
        }
        crossedSendGate = true
        current = recordNativeChatQueueStatus(this.deps, current, 'submitted')
      }
      const requestOrigin = nativeQueueRequestOrigin(item, this.deps.store)
      if (!requestOrigin) {
        throw new Error('native_chat_request_origin_unverifiable')
      }
      if (!adapter.supportsSendGuard) {
        beforeSend()
      }
      phase = 'adapter_send'
      span.setAttribute('phase', phase)
      providerCallStarted = true
      // Persist accepted turn IDs before terminal events; durable history supplies the marked ID.
      const { terminal: hasTerminalReceipt, send } = queue.nativeChatQueueReceiptSelection(adapter)
      await prepareStudioSessionModel(item.binding, adapter)
      const result = await send.call(adapter, item.binding, nativeChatQueuePrompt(item), {
        beforeSend,
        // Later writes from `current` drop the note, which is right once the prompt moves on.
        onPreparing: (phase) =>
          void recordNativeChatQueuePreparation(this.deps, current, phase, this.closed),
        attachments,
        requestOrigin
      })
      if (this.closed) {
        return
      }
      phase = 'receipt_validation'
      span.setAttribute('phase', phase)
      if (!crossedSendGate) {
        beforeSend()
      }
      const latest = this.deps.store.get(item.id)
      if (!result?.turnId) {
        throw new Error('native_chat_queue_turn_receipt_missing')
      }
      if (latest && activeStatuses.has(latest.status)) {
        this.deps.store.put({
          ...latest,
          turnId: result.turnId,
          updatedAt: this.deps.now().toISOString()
        })
        this.deps.onChange(latest)
        const scopeKey = nativeChatQueueScopeKey(item)
        const early = this.earlyLifecycles.get(scopeKey)
        this.earlyLifecycles.delete(scopeKey)
        for (const event of early?.values() ?? []) {
          // The terminal promise covers its owned turn, including intermediate assistant IDs.
          if (hasTerminalReceipt && event.lifecycle?.turnId !== result.turnId) {
            continue
          }
          this.acceptEvent(event)
        }
        const afterEvents = this.deps.store.get(item.id)
        if (hasTerminalReceipt && afterEvents && activeStatuses.has(afterEvents.status)) {
          this.deps.store.put({
            ...afterEvents,
            status: 'completed',
            updatedAt: this.deps.now().toISOString()
          })
          this.deps.onChange(item)
          this.requestDrain(scopeKey)
        }
      }
      span.setAttribute('outcome', 'accepted')
      span.end()
    } catch (error) {
      const latest = this.closed ? null : this.deps.store.get(item.id)
      if (!latest || !activeStatuses.has(latest.status)) {
        return
      }
      const early = this.earlyLifecycles.get(nativeChatQueueScopeKey(item))
      const interrupted = queue.nativeChatQueueInterruptedReceipt(adapter, error, early)
      if (interrupted?.lifecycle?.state === 'interrupted') {
        this.deps.store.put({ ...latest, turnId: interrupted.lifecycle.turnId })
        this.acceptEvent(interrupted)
        span.setAttribute('outcome', 'interrupted')
        span.end()
        return
      }
      const notSent = !providerCallStarted || (adapter.supportsSendGuard && !crossedSendGate)
      // An agent that answered the turn with an error ended it: a known failure, not a
      // send whose outcome needs review, so the queue keeps moving.
      const answeredFailure = !notSent && error instanceof AcpRequestError
      const status = notSent || answeredFailure ? 'failed' : 'unknown'
      const errorCode = nativeChatQueueErrorCode(error)
      if (notSent && errorCode === 'native_chat_quota_paused') {
        recordNativeChatQueueStatus(this.deps, latest, 'queued')
        span.setAttribute('outcome', 'quota_paused')
        span.end()
        return
      }
      if (phase === 'adapter_send') {
        phase =
          !providerCallStarted || (adapter.supportsSendGuard && !crossedSendGate)
            ? 'adapter_before_send'
            : 'adapter_after_send'
      }
      const diagnosticErrorCode = studioDiagnosticErrorCode(
        error,
        'native_chat_queue_dispatch_failed'
      )
      this.deps.store.put({
        ...latest,
        status,
        failureKind: answeredFailure ? 'execution' : status === 'failed' ? 'not_sent' : undefined,
        errorCode,
        updatedAt: this.deps.now().toISOString()
      })
      this.deps.onChange(latest)
      if (!answeredFailure && this.earlyLifecycles.get(nativeChatQueueScopeKey(item))?.size) {
        this.deps.store.putScopeState(item, 'unknown', this.deps.now().toISOString())
      }
      span.setAttribute('outcome', status === 'failed' ? 'rejected' : 'unknown')
      span.setAttribute('phase', phase)
      span.setAttribute('error_code', diagnosticErrorCode)
      span.fail(diagnosticErrorCode)
    } finally {
      this.earlyLifecycles.delete(nativeChatQueueScopeKey(item))
    }
  }
}
