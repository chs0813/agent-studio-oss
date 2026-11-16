import type { WebContents } from 'electron'
import type { NativeChatTranscriptSubscription } from '../native-chat/transcript-watch'
import { nativeSessionSubscriptions } from './native-chat-session-adapters'

export type LiveSubscription = {
  subscription: NativeChatTranscriptSubscription
}

export type PendingSubscription = {
  controller: AbortController
}

export const liveSubscriptions = new Map<number, Map<string, LiveSubscription>>()

export const pendingSubscriptions = new Map<number, Map<string, PendingSubscription>>()

export const senderCleanupRegistered = new Set<number>()

export function teardownSubscription(senderId: number, subscriptionId: string): void {
  const pendingBySubId = pendingSubscriptions.get(senderId)
  pendingBySubId?.get(subscriptionId)?.controller.abort()
  pendingBySubId?.delete(subscriptionId)
  if (pendingBySubId?.size === 0) {
    pendingSubscriptions.delete(senderId)
  }
  const bySubId = liveSubscriptions.get(senderId)
  const live = bySubId?.get(subscriptionId)
  if (!live || !bySubId) {
    const nativeBySubId = nativeSessionSubscriptions.get(senderId)
    nativeBySubId?.delete(subscriptionId)
    if (nativeBySubId?.size === 0) {
      nativeSessionSubscriptions.delete(senderId)
    }
    return
  }
  live.subscription.unsubscribe()
  bySubId.delete(subscriptionId)
  if (bySubId.size === 0) {
    liveSubscriptions.delete(senderId)
  }
  const nativeBySubId = nativeSessionSubscriptions.get(senderId)
  nativeBySubId?.delete(subscriptionId)
  if (nativeBySubId?.size === 0) {
    nativeSessionSubscriptions.delete(senderId)
  }
}

export function teardownAllForSender(senderId: number): void {
  // The destroyed event can arrive before async subscription setup stores a watcher.
  senderCleanupRegistered.delete(senderId)
  for (const pending of pendingSubscriptions.get(senderId)?.values() ?? []) {
    pending.controller.abort()
  }
  pendingSubscriptions.delete(senderId)
  nativeSessionSubscriptions.delete(senderId)
  const bySubId = liveSubscriptions.get(senderId)
  if (!bySubId) {
    return
  }
  for (const live of bySubId.values()) {
    live.subscription.unsubscribe()
  }
  liveSubscriptions.delete(senderId)
}

export function registerSenderCleanup(sender: WebContents): void {
  if (senderCleanupRegistered.has(sender.id)) {
    return
  }
  senderCleanupRegistered.add(sender.id)
  // Strict teardown: a closed/reloaded window releases every watcher it owns.
  sender.once('destroyed', () => teardownAllForSender(sender.id))
}

export function beginPendingSubscription(
  senderId: number,
  subscriptionId: string
): PendingSubscription {
  teardownSubscription(senderId, subscriptionId)
  const pending = { controller: new AbortController() }
  const bySubId = pendingSubscriptions.get(senderId) ?? new Map<string, PendingSubscription>()
  bySubId.set(subscriptionId, pending)
  pendingSubscriptions.set(senderId, bySubId)
  return pending
}

export function takePendingSubscription(
  senderId: number,
  subscriptionId: string,
  pending: PendingSubscription
): boolean {
  const bySubId = pendingSubscriptions.get(senderId)
  if (bySubId?.get(subscriptionId) !== pending) {
    return false
  }
  bySubId.delete(subscriptionId)
  if (bySubId.size === 0) {
    pendingSubscriptions.delete(senderId)
  }
  return true
}

export function clearNativeChatSubscriptions(): void {
  const senderIds = new Set([
    ...liveSubscriptions.keys(),
    ...pendingSubscriptions.keys(),
    ...nativeSessionSubscriptions.keys()
  ])
  for (const senderId of senderIds) {
    teardownAllForSender(senderId)
  }
  pendingSubscriptions.clear()
  senderCleanupRegistered.clear()
}

export const _getNativeChatSenderCleanupCountForTest = (): number => senderCleanupRegistered.size

export const _getNativeChatPendingSubscriptionCountForTest = (): number =>
  [...pendingSubscriptions.values()].reduce((count, bySubId) => count + bySubId.size, 0)
