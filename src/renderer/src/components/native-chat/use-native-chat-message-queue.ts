import { useEffect, useState } from 'react'
import type { NativeSessionBinding } from '../../../../shared/native-session-adapter-types'
import {
  nativeChatQueueScopeKey,
  type NativeChatQueueSnapshot
} from '../../../../shared/native-chat-message-queue'

export type NativeChatMessageQueueState = {
  snapshot: NativeChatQueueSnapshot | null
  error: string | null
  isWorking: boolean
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
  return {
    snapshot: current,
    error: current || scopeKey ? error : null,
    isWorking: current?.items.some((item) => item.status === 'working') ?? false
  }
}
