import { useEffect, useMemo, useRef, useState } from 'react'
import type { NativeChatMessage } from '../../../../shared/native-chat-types'
import type { NativeChatQueueSnapshot } from '../../../../shared/native-chat-message-queue'
import type { NativeSessionBinding } from '../../../../shared/native-session-adapter-types'
import {
  nativeChatHistoryHoldsQueueItem,
  nativeChatQueueItemsBeyondWindow
} from './native-chat-queue-transcript-match'

/** Reaches the opening prompt of any realistic turn; read once per item when proven. */
const HISTORY_LOOKUP_LIMIT = 5000
/** A prompt not yet written is retried as the transcript grows, then left as a bubble. */
const MAX_LOOKUPS_PER_ITEM = 5
const LOOKUP_SPACING_MS = 5000

/**
 * Ids of sent queue items whose prompt sits in history older than the loaded window. A long
 * turn pushes its own prompt out of the window; without this the prompt is redrawn as a
 * bubble after everything loaded, i.e. below the output it started.
 */
export function useNativeChatOlderPromptLookup(
  binding: NativeSessionBinding | null,
  snapshot: NativeChatQueueSnapshot | null,
  transcript: readonly NativeChatMessage[],
  olderHistory: boolean
): ReadonlySet<string> {
  const [found, setFound] = useState<ReadonlySet<string>>(() => new Set())
  const attempts = useRef(new Map<string, { count: number; at: number }>())
  const reading = useRef(false)
  const beyond = useMemo(
    () => nativeChatQueueItemsBeyondWindow(snapshot, transcript, olderHistory),
    [snapshot, transcript, olderHistory]
  )
  // Retries follow transcript growth: a prompt not yet written shows up once output does.
  const tailId = transcript.at(-1)?.id

  useEffect(() => {
    if (!binding || reading.current || beyond.length === 0) {
      return
    }
    const now = Date.now()
    const due = beyond.filter((item) => {
      if (found.has(item.id)) {
        return false
      }
      const previous = attempts.current.get(item.id)
      return (
        !previous ||
        (previous.count < MAX_LOOKUPS_PER_ITEM && now - previous.at >= LOOKUP_SPACING_MS)
      )
    })
    if (due.length === 0) {
      return
    }
    for (const item of due) {
      const previous = attempts.current.get(item.id)
      attempts.current.set(item.id, { count: (previous?.count ?? 0) + 1, at: now })
    }
    reading.current = true
    const { agent, sessionId } = binding
    void window.api.nativeChat
      .readSession(
        agent,
        sessionId,
        HISTORY_LOOKUP_LIMIT,
        binding.transcriptPath ?? undefined,
        binding
      )
      .then((result) => {
        const history = 'messages' in result ? result.messages : []
        const held = due
          .filter((item) => nativeChatHistoryHoldsQueueItem(item, history))
          .map((item) => item.id)
        if (held.length > 0) {
          setFound((previous) => new Set([...previous, ...held]))
        }
      })
      .catch(() => undefined)
      .finally(() => {
        reading.current = false
      })
  }, [beyond, binding, found, tailId])

  return found
}
