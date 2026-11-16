import type { Dispatch, SetStateAction } from 'react'
import type { AgentType, NativeChatMessage } from '../../../../shared/native-chat-types'
import {
  hasMoreNativeChatHistory,
  NATIVE_CHAT_PAGE,
  nextNativeChatLimit
} from './native-chat-pagination'
import type { ReadState } from './native-chat-live-session-types'
import type { NativeChatSessionTransport } from './native-chat-session-transport'
import type { TranscriptLifecycleControl } from './use-native-chat-transcript-lifecycle'
import {
  compactArchiveOffset,
  noteClaudeTailPage,
  rememberCompactArchiveOffset
} from './native-chat-compact-archive'

export function noteClaudeSessionPage(
  limit: { current: number },
  result:
    | {
        messages?: readonly NativeChatMessage[]
        hasMore?: boolean
        beforeOffset?: number
      }
    | null
    | undefined,
  messageCount: number,
  setHasMore: (value: boolean) => void
): void {
  noteClaudeTailPage(limit, result, messageCount, setHasMore, hasMoreNativeChatHistory)
}

type Current<T> = { current: T }

function prependTranscriptPage(
  current: readonly NativeChatMessage[],
  older: readonly NativeChatMessage[]
): NativeChatMessage[] | null {
  const seen = new Set(current.map((message) => message.id))
  const fresh = older.filter((message) => !seen.has(message.id))
  return fresh.length === 0 ? null : [...fresh, ...current]
}

export function loadEarlierNativeChatPage(args: {
  agent: AgentType
  sessionId: string | null
  transcriptPath: string | null | undefined
  transport: NativeChatSessionTransport
  context?: Parameters<NativeChatSessionTransport['readSession']>[4]
  hasMore: boolean
  loadingEarlier: boolean
  read: ReadState
  limit: Current<number>
  epoch: Current<number>
  enabled: Current<boolean>
  latestSessionId: Current<string | null>
  latestTransport: Current<NativeChatSessionTransport>
  lifecycle: TranscriptLifecycleControl
  setRead: Dispatch<SetStateAction<ReadState>>
  setHasMore: Dispatch<SetStateAction<boolean>>
  setLoadingEarlier: Dispatch<SetStateAction<boolean>>
}): void {
  if (
    !args.enabled.current ||
    !args.sessionId ||
    args.loadingEarlier ||
    !args.hasMore ||
    args.read.phase !== 'ready'
  ) {
    return
  }
  const sessionId = args.sessionId
  const archiveOffset = compactArchiveOffset(args.limit)
  const nextLimit = nextNativeChatLimit(args.limit.current)
  const requestEpoch = args.epoch.current
  const lifecycleRevision = args.lifecycle.revision()
  const currentMessages = args.read.messages
  args.setLoadingEarlier(true)
  const read =
    archiveOffset === undefined
      ? args.transport.readSession(
          args.agent,
          sessionId,
          nextLimit,
          args.transcriptPath ?? undefined,
          args.context
        )
      : args.transport.readSession(
          args.agent,
          sessionId,
          NATIVE_CHAT_PAGE,
          args.transcriptPath ?? undefined,
          { ...args.context, beforeOffset: archiveOffset }
        )
  void read
    .then((result) => {
      if (
        !args.enabled.current ||
        args.latestSessionId.current !== sessionId ||
        args.latestTransport.current !== args.transport ||
        args.epoch.current !== requestEpoch ||
        !result ||
        'error' in result
      ) {
        return
      }
      if (archiveOffset === undefined) {
        args.limit.current = nextLimit
        args.setRead({ phase: 'ready', messages: result.messages })
        args.lifecycle.replaceFromPagination(result.lifecycle, lifecycleRevision)
        args.setHasMore(hasMoreNativeChatHistory(result.messages.length, nextLimit))
        return
      }
      const merged = prependTranscriptPage(currentMessages, result.messages)
      const nextOffset = result.beforeOffset ?? archiveOffset
      if (!merged || nextOffset >= archiveOffset) {
        rememberCompactArchiveOffset(args.limit, null)
        args.setHasMore(false)
        return
      }
      args.setRead({ phase: 'ready', messages: merged })
      args.lifecycle.replaceFromPagination(result.lifecycle, lifecycleRevision)
      const hasMore = result.hasMore === true
      args.setHasMore(hasMore)
      rememberCompactArchiveOffset(args.limit, hasMore ? nextOffset : null)
    })
    .catch(() => undefined)
    .finally(() => {
      if (args.enabled.current && args.epoch.current === requestEpoch) {
        args.setLoadingEarlier(false)
      }
    })
}
