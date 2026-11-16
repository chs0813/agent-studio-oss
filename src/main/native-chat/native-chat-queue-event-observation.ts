import { nativeChatQueueFinalId } from './native-chat-queue-receipt-selection'
import { normalizeNativeChatQueueScope } from './native-chat-message-queue-identity'
import {
  nativeQueueArtifactPatch,
  rememberNativeQueueEarlyEvent
} from './native-chat-queue-artifact-receipts'
import type {
  NativeChatQueueItem,
  NativeChatQueueScope
} from '../../shared/native-chat-message-queue'
import type {
  NativeSessionAdapter,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import type { NativeChatMessageQueueStore } from './native-chat-message-queue-store'
import { nativeChatQueueScopeKey } from './native-chat-message-queue-store'
import { nativeChatProgressPatch } from './native-chat-progress-observation'

export function observeNativeChatQueueStatus(
  item: NativeChatQueueItem,
  status: NativeChatQueueItem['status'],
  at: string
): NativeChatQueueItem {
  // A compaction note only describes the dispatching step that set it.
  const { preparation: _preparation, ...rest } = item
  return {
    ...rest,
    status,
    updatedAt: at,
    ...(status === 'submitted' && !item.lastProgressAt ? { lastProgressAt: at } : {})
  }
}

export function observeNativeChatQueueEvent(
  original: NativeChatQueueItem | undefined,
  event: NativeSessionEvent,
  at: string
): NativeChatQueueItem | undefined {
  let active = original
  if (
    active &&
    event.awaitingApproval !== undefined &&
    active.awaitingApproval !== event.awaitingApproval
  ) {
    active = {
      ...active,
      awaitingApproval: event.awaitingApproval,
      ...(!event.awaitingApproval ? { lastProgressAt: at } : {})
    }
  }
  const progress = active && nativeChatProgressPatch(active, event, at)
  return active && progress ? { ...active, ...progress } : active
}

export function recordNativeChatQueueProviderError(
  store: NativeChatMessageQueueStore,
  scope: NativeChatQueueScope,
  at: string
): void {
  const active = store
    .list(nativeChatQueueScopeKey(scope))
    .find((item) => ['dispatching', 'submitted', 'working'].includes(item.status))
  if (active) {
    store.put({
      ...active,
      status: 'unknown',
      errorCode: 'native_chat_queue_provider_error',
      updatedAt: at
    })
  } else {
    store.putScopeState(scope, 'unknown', at)
  }
}

export function recordNativeChatExternalLifecycle(
  store: NativeChatMessageQueueStore,
  scope: NativeChatQueueScope,
  lifecycle: NonNullable<NativeSessionEvent['lifecycle']>,
  at: string
): 'ignored' | 'idle' | 'working' {
  const scopeKey = nativeChatQueueScopeKey(scope)
  if (lifecycle.state === 'working') {
    const settled = store.getScopeState(scopeKey)
    // A turn Studio stopped keeps its id on the idle state; its late events are not new work.
    if (settled?.state === 'idle' && settled.turnId === lifecycle.turnId) {
      return 'ignored'
    }
    if (
      store
        .list(scopeKey)
        .some(
          (item) =>
            item.turnId === lifecycle.turnId && ['completed', 'interrupted'].includes(item.status)
        )
    ) {
      return 'ignored'
    }
    store.putScopeState(scope, 'working', at, lifecycle.turnId)
    return 'working'
  }
  const current = store.getScopeState(scopeKey)
  if (current?.turnId && current.turnId !== lifecycle.turnId && current.state !== 'idle') {
    return 'ignored'
  }
  store.putScopeState(scope, 'idle', at)
  return 'idle'
}

export function recordNativeChatQueueStatus(
  dependencies: {
    store: NativeChatMessageQueueStore
    now: () => Date
    onChange: (scope: NativeChatQueueScope) => void
  },
  item: NativeChatQueueItem,
  status: NativeChatQueueItem['status']
): NativeChatQueueItem {
  const updated = observeNativeChatQueueStatus(item, status, dependencies.now().toISOString())
  dependencies.store.put(updated)
  dependencies.onChange(updated)
  return updated
}

/** Notes why a dispatching prompt has not been submitted yet; ignored once it left dispatching. */
export function recordNativeChatQueuePreparation(
  dependencies: Parameters<typeof recordNativeChatQueueStatus>[0],
  item: NativeChatQueueItem,
  preparation: NonNullable<NativeChatQueueItem['preparation']>,
  closed: boolean
): NativeChatQueueItem {
  if (closed || dependencies.store.get(item.id)?.status !== 'dispatching') {
    return item
  }
  const updated = { ...item, preparation, updatedAt: dependencies.now().toISOString() }
  dependencies.store.put(updated)
  dependencies.onChange(updated)
  return updated
}

export function nativeChatQueueLifecyclePatch(
  event: NativeSessionEvent
): Partial<NativeChatQueueItem> {
  if (!event.lifecycle) {
    return {}
  }
  if (event.quotaExhausted && event.lifecycle.state !== 'working') {
    return {
      status: event.quotaExecutionNotStarted ? 'failed' : 'unknown',
      errorCode: 'quota_exhausted',
      turnId: event.lifecycle.turnId,
      awaitingApproval: false,
      ...(event.quotaExecutionNotStarted ? { failureKind: 'not_sent' as const } : {}),
      ...(event.quotaIdentity ? { quotaIdentity: event.quotaIdentity } : {})
    }
  }
  const failed = event.terminalFailure && event.lifecycle.state !== 'working'
  return {
    status: failed ? 'failed' : event.lifecycle.state,
    turnId: event.lifecycle.turnId,
    ...(failed
      ? {
          errorCode: event.error ?? 'native_session_failed',
          awaitingApproval: false,
          failureKind: 'execution' as const
        }
      : {})
  }
}

export function acceptNativeChatQueueEvent(
  event: NativeSessionEvent,
  deps: {
    store: NativeChatMessageQueueStore
    adapters: ReadonlyMap<string, NativeSessionAdapter>
    now: () => Date
    onChange: (scope: NativeChatQueueScope) => void
    earlyLifecycles: Map<string, Map<string, NativeSessionEvent>>
    acceptExternalLifecycle: (scope: NativeChatQueueScope, event: NativeSessionEvent) => void
    requestDrain: (scopeKey: string) => void
  }
): void {
  const scope = normalizeNativeChatQueueScope({ hostKey: 'local', binding: event.binding })
  if (event.error && !event.lifecycle) {
    recordNativeChatQueueProviderError(deps.store, scope, deps.now().toISOString())
    deps.onChange(scope)
    return
  }
  const scopeKey = nativeChatQueueScopeKey(scope)
  const original = deps.store
    .list(scopeKey)
    .find((item) => ['dispatching', 'submitted', 'working'].includes(item.status))
  const external = deps.store.getScopeState(scopeKey)
  const expectedTurn = original?.turnId ?? external?.turnId
  if (
    event.quotaExhausted &&
    event.quotaIdentity?.provider === event.binding.agent &&
    event.lifecycle &&
    event.lifecycle.state !== 'working' &&
    (!expectedTurn || expectedTurn === event.lifecycle.turnId)
  ) {
    const at = deps.now().toISOString()
    if (!external) {
      deps.store.putScopeState(scope, 'unknown', at, event.lifecycle.turnId)
    }
    deps.store.putQuotaHold(scopeKey, {
      identity: event.quotaIdentity,
      observedAt: at,
      ...(event.quotaResetAt ? { resetAt: event.quotaResetAt } : {})
    })
  }
  const active = observeNativeChatQueueEvent(original, event, deps.now().toISOString())
  const persistObservation = () => {
    if (active && active !== original) {
      deps.store.put(active)
      deps.onChange(scope)
    }
  }
  if (!event.lifecycle) {
    persistObservation()
    return
  }
  if (!active) {
    deps.acceptExternalLifecycle(scope, event)
    return
  }
  if (!active.turnId) {
    persistObservation()
    rememberNativeQueueEarlyEvent(deps.earlyLifecycles, scopeKey, event)
    return
  }
  if (active.turnId !== event.lifecycle.turnId) {
    persistObservation()
    deps.acceptExternalLifecycle(scope, event)
    return
  }
  deps.store.put({
    ...active,
    ...nativeQueueArtifactPatch(active.artifactRefs, event.artifactRefs),
    finalMessageId: nativeChatQueueFinalId(deps.adapters, event, active),
    ...nativeChatQueueLifecyclePatch(event),
    updatedAt: deps.now().toISOString()
  })
  deps.onChange(scope)
  if (event.lifecycle.state !== 'working') {
    deps.acceptExternalLifecycle(scope, event)
    deps.requestDrain(scopeKey)
  }
}
