import { useCallback, useRef, useState } from 'react'
import type { NativeChatSession } from '../../../../shared/native-chat-types'

type ContextFrame = Pick<NativeChatSession, 'contextUsage' | 'contextCompaction'>

/** Presentation of provider facts, scoped to the same source identity as the transcript. */
export function useNativeChatContextState(sourceKey: string) {
  const currentSource = useRef(sourceKey)
  currentSource.current = sourceKey
  const [received, setReceived] = useState<ContextFrame & { sourceKey: string }>({ sourceKey })
  const receiveContext = useCallback(
    (frame: ContextFrame) => {
      if (
        currentSource.current !== sourceKey ||
        (!frame.contextUsage && !frame.contextCompaction)
      ) {
        return
      }
      setReceived((previous) => ({
        ...(previous.sourceKey === sourceKey ? previous : {}),
        sourceKey,
        ...(frame.contextUsage ? { contextUsage: frame.contextUsage } : {}),
        ...(frame.contextCompaction ? { contextCompaction: frame.contextCompaction } : {})
      }))
    },
    [sourceKey]
  )
  return {
    contextUsage: received.sourceKey === sourceKey ? received.contextUsage : undefined,
    contextCompaction: received.sourceKey === sourceKey ? received.contextCompaction : undefined,
    receiveContext
  }
}
