import { useCallback } from 'react'
import {
  appendPendingSendCache,
  nextNativeChatPendingSendId,
  readPendingSendCache,
  writePendingSendCache,
  type NativeChatPendingSend,
  type NativeChatPendingSendScope
} from './native-chat-pending'

import type { NativeChatMessage } from '../../../../shared/native-chat-types'
type Input = {
  messages: readonly NativeChatMessage[]
  pendingScope: NativeChatPendingSendScope
  setWorkingInterrupted: (value: boolean) => void
  setPending: (value: NativeChatPendingSend[]) => void
}
export function useNativeChatOptimisticActions({
  messages,
  pendingScope,
  setWorkingInterrupted,
  setPending
}: Input) {
  const onOptimisticSend = useCallback(
    (text: string, imagePaths?: string[]) => {
      setWorkingInterrupted(false)
      const sentAt = Date.now()
      const boundary = messages.at(-1)
      const entry: NativeChatPendingSend = {
        id: nextNativeChatPendingSendId(sentAt),
        text,
        sentAt,
        afterMessageId: boundary?.id ?? null,
        afterMessageTimestamp: boundary?.timestamp ?? null,
        ...(imagePaths ? { imagePaths } : {})
      }
      setPending(appendPendingSendCache(pendingScope, entry))
      return entry.id
    },
    [pendingScope, messages, setPending, setWorkingInterrupted]
  )
  const onOptimisticSendCanceled = useCallback(
    (pendingId: string) => {
      // Why: detach/interrupt cancels the delayed Enter, so its optimistic echo
      // must not come back from the pane cache as a prompt that was delivered.
      const next = readPendingSendCache(pendingScope).filter((entry) => entry.id !== pendingId)
      setPending(writePendingSendCache(pendingScope, next))
    },
    [pendingScope, setPending]
  )

  return { onOptimisticSend, onOptimisticSendCanceled }
}
