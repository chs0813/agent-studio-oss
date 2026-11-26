import { useEffect, useState } from 'react'
import type { NativeSessionBinding } from '../../../../shared/native-session-adapter-types'
import {
  nativeChatQueueScopeKey,
  type NativeChatQueueItem,
  type NativeChatQueueSnapshot,
  isActiveNativeChatQueueStatus
} from '../../../../shared/native-chat-message-queue'

export type NativeChatMessageQueueState = {
  snapshot: NativeChatQueueSnapshot | null
  error: string | null
  isWorking: boolean
  /** When the in-flight delivery was accepted (epoch ms): the host's own turn start, so a
   *  remounted view keeps counting from it instead of from the moment it was opened. */
  workingStartedAt: number | null
}

export function useNativeChatMessageQueue(
  binding: NativeSessionBinding | null
): NativeChatMessageQueueState {
  const scopeKey = binding ? nativeChatQueueScopeKey({ hostKey: 'local', binding }) : null
  const [snapshot, setSnapshot] = useState<NativeChatQueueSnapshot | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!binding || !scopeKey) {
      return
    }
    let active = true
    let received = false
    setSnapshot(null)
    setError(null)
    const remove = window.api.nativeChat.onQueueChanged((next) => {
      if (active && nativeChatQueueScopeKey(next) === scopeKey) {
        received = true
        setSnapshot(next)
      }
    })
    void window.api.nativeChat
      .getQueue(binding.agent, binding.sessionId, binding)
      .then((next) => {
        if (active && !received) {
          setSnapshot(next)
        }
      })
      .catch(() => {
        if (active) {
          setError('消息队列读取失败，请重新打开会话。')
        }
      })
    return () => {
      active = false
      remove()
    }
  }, [scopeKey, binding])
  const current = snapshot && nativeChatQueueScopeKey(snapshot) === scopeKey ? snapshot : null
  const isWorking = current ? nativeChatQueueWorking(current.items) : false
  return {
    snapshot: current,
    error: current || scopeKey ? error : null,
    isWorking,
    workingStartedAt: isWorking && current ? queueWorkingStartedAt(current.items) : null
  }
}

/** Same rule as the Agent's header activity: a prompt handed to the provider is work in progress
 *  even before its first streamed word (Claude warming or compacting sends nothing for minutes).
 *  Why: counting only 'working' showed an idle chat with a running clock while the header said busy. */
export function nativeChatQueueWorking(items: readonly Pick<NativeChatQueueItem, 'status'>[]) {
  return items.some((item) => isActiveNativeChatQueueStatus(item.status))
}

/** Start of the in-flight delivery — the same anchor as the Agent's global activity
 *  (`since`), so the chat clock and the header clock agree. */
export function queueWorkingStartedAt(
  items: readonly Pick<NativeChatQueueItem, 'status' | 'createdAt'>[]
): number | null {
  const createdAt = items.find((item) => isActiveNativeChatQueueStatus(item.status))?.createdAt
  const parsed = createdAt ? Date.parse(createdAt) : Number.NaN
  return Number.isFinite(parsed) ? parsed : null
}
