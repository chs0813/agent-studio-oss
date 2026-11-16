import {
  abandonManagedNativeRequest,
  type NativeRecoveryDecision
} from './native-chat-recovery-abandon'
import { NativeChatDirectReplies } from './native-chat-direct-replies'
import type { StudioDirectMessageStore } from '../collaboration-kernel/studio-direct-message-store'
import { hasNativeChatFolderActivity, nativeChatQueueSnapshot } from './native-chat-folder-lock'
import type { NativeChatMessageQueueDependencies } from './native-chat-message-queue-owner'
import { readNativeQueueFinal } from './native-chat-queue-final'
export type { NativeChatMessageQueueDependencies } from './native-chat-message-queue-owner'
import {
  previewNativeQueueQuota,
  findNativeQuotaHold,
  nativeQuotaRecoveryCandidates
} from './native-chat-quota-preview'
import { recoverOwnedNativeChatQuota } from './native-chat-quota-recovery'
import type { NativeQuotaIdentity } from '../../shared/native-session-adapter-types'
import {
  findManagedNativeQueueRequest,
  findManagedNativeQueueAttempt,
  type NativeChatQueueAttempt
} from './native-chat-message-queue-attempt'
import {
  normalizeNativeChatQueueScope,
  type NativeChatQueueEnqueueInput
} from './native-chat-message-queue-identity'
import {
  retryNativeQueueItem,
  retryEaselQueueItem,
  enqueueNativeQueueItem,
  enqueueManagedNativeQueueRequest,
  transitionOwnedNativeQueueItem
} from './native-chat-message-queue-admission'
import type {
  NativeChatQueueItem,
  NativeChatEaselRetry,
  NativeChatQueueScope,
  NativeChatQueueSnapshot
} from '../../shared/native-chat-message-queue'
import { validateNativeSessionAttachments } from '../native-session/native-session-attachment-validation'
import {
  reconcileManagedNativeQueueRequest,
  listUnknownManagedNativeQueueRequests,
  reviewManagedNativeQueueRequest,
  type NativeQueueReviewRequest
} from './native-chat-queue-durable-recovery'
import { NativeChatMessageQueueDispatcher } from './native-chat-message-queue-dispatcher'
import * as activity from './native-chat-queue-activity'
import { appendNativeQueueInput } from './native-chat-queue-append'
import {
  reviewExternalNativeQueue,
  resolveExternalNativeQueue
} from './native-chat-external-recovery'
import {
  resolveUnknownNativeQueueItem,
  abortNativeQueueItem,
  abortNativeQueueScope,
  steerNativeQueueItem
} from './native-chat-message-queue-interruption'
import {
  NativeChatMessageQueueStore,
  nativeChatQueueScopeKey
} from './native-chat-message-queue-store'

const MAX_OPEN_ITEMS_PER_SCOPE = 100
const MAX_OPEN_ITEMS_TOTAL = 5_000

type QueueListener = (snapshot: NativeChatQueueSnapshot) => void

export class NativeChatMessageQueue {
  private readonly store: NativeChatMessageQueueStore
  private readonly now: () => Date
  private readonly maxOpenItemsPerScope: number
  private readonly maxOpenItemsTotal: number
  private readonly listeners = new Map<string, Set<QueueListener>>()
  private readonly allListeners = new Set<QueueListener>()
  private readonly dispatcher: NativeChatMessageQueueDispatcher
  private closed = false
  private readonly directReplies = new NativeChatDirectReplies((scope) => this.publish(scope))

  constructor(private readonly deps: NativeChatMessageQueueDependencies) {
    this.store = new NativeChatMessageQueueStore(deps.databasePath)
    this.now = deps.now ?? (() => new Date())
    this.maxOpenItemsPerScope = deps.maxOpenItemsPerScope ?? MAX_OPEN_ITEMS_PER_SCOPE
    this.maxOpenItemsTotal = deps.maxOpenItemsTotal ?? MAX_OPEN_ITEMS_TOTAL
    this.store.recoverInterruptedRuntime(this.now().toISOString())
    this.dispatcher = new NativeChatMessageQueueDispatcher({
      store: this.store,
      adapters: deps.adapters,
      now: this.now,
      validateAttachments: deps.validateAttachments ?? validateNativeSessionAttachments,
      onChange: (scope) => this.emit(scope),
      ...(deps.workingFolderExists ? { workingFolderExists: deps.workingFolderExists } : {})
    })
    for (const scopeKey of this.store.listQueuedScopeKeys()) {
      this.dispatcher.requestDrain(scopeKey)
    }
  }

  enqueue = (input: NativeChatQueueEnqueueInput): NativeChatQueueItem => this.enqueueAttempt(input)

  private enqueueAttempt(
    input: NativeChatQueueEnqueueInput,
    retryOfItemId?: string,
    easelRetry?: NativeChatEaselRetry
  ): NativeChatQueueItem {
    this.assertOpen()
    return enqueueNativeQueueItem(
      input,
      {
        store: this.store,
        now: this.now,
        maxOpenItemsPerScope: this.maxOpenItemsPerScope,
        maxOpenItemsTotal: this.maxOpenItemsTotal,
        onEnqueued: (scope) => {
          this.emit(scope)
          this.dispatcher.requestDrain(nativeChatQueueScopeKey(scope))
        }
      },
      retryOfItemId,
      easelRetry
    )
  }

  /** A managed job keeps its admitted session even when the Agent opens another session. */
  findManagedRequest = (
    managedAgentId: string,
    idempotencyKey: string
  ): NativeChatQueueItem | null =>
    findManagedNativeQueueRequest(this.owner().store, managedAgentId, idempotencyKey)

  /** Admission checks still belong to the native send host before this synchronous enqueue. */
  enqueueManagedRequest(input: NativeChatQueueEnqueueInput): NativeChatQueueItem {
    this.assertOpen()
    return enqueueManagedNativeQueueRequest(input, this.store, (entry) => this.enqueue(entry))
  }

  findManagedRequestAttempt = (
    managedAgentId: string,
    key: string,
    itemId?: string
  ): NativeChatQueueAttempt | null =>
    findManagedNativeQueueAttempt(this.owner().store, managedAgentId, key, itemId)

  async reconcileManagedRequest(
    managedAgentId: string,
    idempotencyKey: string,
    attempt?: { itemId?: string }
  ) {
    return reconcileManagedNativeQueueRequest(this.owner(), managedAgentId, idempotencyKey, attempt)
  }

  abandonManagedRequest = (...args: [string, string, string, NativeRecoveryDecision]) =>
    abandonManagedNativeRequest(this.owner(), ...args)

  list = (scope: NativeChatQueueScope): NativeChatQueueSnapshot =>
    this.directReplies.project(nativeChatQueueSnapshot(this.store, scope))

  listActivity = () => activity.readNativeChatQueueActivity(this.store)
  listScopeBindings = () => this.store.listScopeStates().map((entry) => entry.scope.binding)
  listOpenActivity = () => activity.readNativeChatQueueActivity(this.store, true)
  listOpenItems = () => this.store.listOpenItems()
  hasPendingManagedRequests = (prefix: string) => activity.hasPendingRequests(this.store, prefix)
  listUnknownManagedRequests = () => listUnknownManagedNativeQueueRequests(this.owner())
  reviewManagedRequest = async (input: NativeQueueReviewRequest) =>
    reviewManagedNativeQueueRequest(this.owner(), input)

  hasWorkingFolderWithin = (folderPath: string): boolean =>
    hasNativeChatFolderActivity(this.store, folderPath)

  readFinal = (item: NativeChatQueueItem) => readNativeQueueFinal(this.owner(), item)
  appendToActiveTurn = (
    scope: NativeChatQueueScope,
    itemId: string,
    text: string,
    clientRequestId: string
  ) => appendNativeQueueInput(this.owner(), scope, itemId, text, clientRequestId)

  getQuotaHold = (identity: NativeQuotaIdentity) => findNativeQuotaHold(this.store, identity)

  listQuotaRecoveryCandidates() {
    this.assertOpen()
    return nativeQuotaRecoveryCandidates(this.store, this.deps.adapters)
  }

  recoverQuota = async (
    scope: NativeChatQueueScope,
    expectedItemIds?: readonly string[],
    expectedIdentity?: NativeQuotaIdentity,
    canRecover?: () => boolean
  ): Promise<boolean> =>
    recoverOwnedNativeChatQuota(this.owner(), scope, {
      probe: this.deps.probeQuotaRecovery,
      retryRefused: (item) => void this.retryFailed(item, item.id, 'new_attempt'),
      expectedItemIds,
      expectedIdentity,
      canRecover
    })

  previewQuotaRecovery = async (scope: NativeChatQueueScope) =>
    previewNativeQueueQuota(this.owner(), scope)

  subscribe(scope: NativeChatQueueScope, listener: QueueListener): () => void {
    const normalized = normalizeNativeChatQueueScope(scope)
    const scopeKey = nativeChatQueueScopeKey(normalized)
    const listeners = this.listeners.get(scopeKey) ?? new Set<QueueListener>()
    listeners.add(listener)
    this.listeners.set(scopeKey, listeners)
    listener(this.list(normalized))
    return () => {
      listeners.delete(listener)
      if (listeners.size === 0) {
        this.listeners.delete(scopeKey)
      }
    }
  }

  connectDirectMessages = (source: StudioDirectMessageStore) => this.directReplies.connect(source)

  subscribeAll(listener: QueueListener): () => void {
    this.allListeners.add(listener)
    return () => this.allListeners.delete(listener)
  }

  cancelQueued(
    scope: NativeChatQueueScope,
    itemId: string,
    source: NativeChatQueueItem['cancellationSource'] = 'unknown'
  ): NativeChatQueueItem {
    return transitionOwnedNativeQueueItem(
      this.owner(),
      scope,
      itemId,
      ['queued', 'dispatching', 'failed'],
      'cancelled',
      source
    )
  }

  retryFailed(
    scope: NativeChatQueueScope,
    itemId: string,
    mode?: 'new_attempt'
  ): NativeChatQueueItem {
    this.assertOpen()
    const item = retryNativeQueueItem({
      store: this.store,
      scope,
      itemId,
      mode,
      requeue: () =>
        transitionOwnedNativeQueueItem(this.owner(), scope, itemId, ['failed'], 'queued'),
      enqueueAttempt: (input, parentId, proof) => this.enqueueAttempt(input, parentId, proof)
    })
    this.dispatcher.requestDrain(nativeChatQueueScopeKey(scope))
    return item
  }

  /** Only the frozen source-video owner may supply a verified failed report and new prompt. */
  retryEaselStage(
    parent: NativeChatQueueItem,
    text: string,
    proof: NativeChatEaselRetry
  ): NativeChatQueueItem {
    this.assertOpen()
    return retryEaselQueueItem(this.store, parent, text, proof, this.enqueueAttempt.bind(this))
  }

  resolveUnknown = (
    scope: NativeChatQueueScope,
    itemId: string,
    resolution: 'completed' | 'interrupted' | 'not_sent'
  ) => resolveUnknownNativeQueueItem(this.owner(), scope, itemId, resolution)

  reviewExternalUnknown = (scope: NativeChatQueueScope) =>
    reviewExternalNativeQueue(this.owner(), scope)

  resolveExternalUnknown = async (scope: NativeChatQueueScope): Promise<void> =>
    resolveExternalNativeQueue(this.owner(), scope)

  steerQueued(scope: NativeChatQueueScope, itemId: string): Promise<NativeChatQueueItem> {
    return steerNativeQueueItem(this.owner(), scope, itemId)
  }

  abortActive = async (scope: NativeChatQueueScope) => abortNativeQueueScope(this.owner(), scope)

  abortItem = async (scope: NativeChatQueueScope, itemId: string): Promise<void> =>
    abortNativeQueueItem(this.owner(), scope, itemId)

  private owner() {
    this.assertOpen()
    return {
      store: this.store,
      adapters: this.deps.adapters,
      now: this.now,
      isClosed: () => this.closed,
      emit: (next: NativeChatQueueScope) => this.emit(next),
      requestDrain: (scopeKey: string) => this.dispatcher.requestDrain(scopeKey)
    }
  }

  diagnostics = () => ({ open: !this.closed, pending: this.closed ? null : this.store.countOpen() })

  close(): void {
    if (this.closed) {
      return
    }
    this.closed = true
    this.directReplies.close()
    this.dispatcher.close()
    this.listeners.clear()
    this.allListeners.clear()
    this.store.recoverInterruptedRuntime(this.now().toISOString())
    this.store.close()
  }

  private publish(scope: NativeChatQueueScope): void {
    const snapshot = this.list(scope)
    const scoped = this.listeners.get(nativeChatQueueScopeKey(scope)) ?? []
    for (const listener of [...scoped, ...this.allListeners]) {
      listener(snapshot)
    }
  }

  private emit(scope: NativeChatQueueScope): void {
    this.publish(scope)
    // Any change can free a folder another chat is waiting on.
    this.dispatcher?.folderWaiters.wake((scopeKey) => this.dispatcher.requestDrain(scopeKey))
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new Error('native_chat_queue_closed')
    }
  }
}
