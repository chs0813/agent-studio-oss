import { useCallback } from 'react'
import type {
  AgentType,
  NativeChatMessage,
  NativeChatTurnLifecycle
} from '../../../../shared/native-chat-types'
import { hasMoreNativeChatHistory, nextNativeChatLimit } from './native-chat-pagination'
import type { NativeChatSessionTransport } from './native-chat-session-transport'
import { replaceNativeChatSessionCache } from './native-chat-session-cache'

export type NativeChatReadState =
  | { phase: 'loading' }
  | { phase: 'ready'; messages: NativeChatMessage[] }
  | { phase: 'error'; error: string }

type LifecycleControl = {
  revision: () => number
  replaceFromPagination: (lifecycle: NativeChatTurnLifecycle | undefined, revision: number) => void
}

export function useNativeChatLoadEarlier(args: {
  agent: AgentType
  sessionId: string | null
  transcriptPath?: string | null
  runtimeEnvironmentId?: string | null
  transport: NativeChatSessionTransport
  hasMore: boolean
  loadingEarlier: boolean
  readPhase: NativeChatReadState['phase']
  limitRef: { current: number }
  epochRef: { current: number }
  latestSessionId: { current: string | null }
  latestTransport: { current: NativeChatSessionTransport }
  lifecycle: LifecycleControl
  setRead: (state: NativeChatReadState) => void
  setHasMore: (value: boolean) => void
  setLoadingEarlier: (value: boolean) => void
}): () => void {
  return useCallback(() => {
    const { agent, sessionId, transcriptPath, runtimeEnvironmentId, transport } = args
    if (!sessionId || args.loadingEarlier || !args.hasMore || args.readPhase !== 'ready') {
      return
    }
    const nextLimit = nextNativeChatLimit(args.limitRef.current)
    const requestEpoch = args.epochRef.current
    const lifecycleRevision = args.lifecycle.revision()
    args.setLoadingEarlier(true)
    void transport
      .readSession(agent, sessionId, nextLimit, transcriptPath ?? undefined)
      .then((result) => {
        if (
          args.latestSessionId.current !== sessionId ||
          args.latestTransport.current !== transport ||
          args.epochRef.current !== requestEpoch
        ) {
          return
        }
        if (!result || 'error' in result) {
          return
        }
        args.limitRef.current = nextLimit
        const cached = replaceNativeChatSessionCache(
          { agent, sessionId, runtimeEnvironmentId },
          {
            messages: result.messages,
            hasMore: hasMoreNativeChatHistory(result.messages.length, nextLimit),
            limit: nextLimit,
            lifecycle: result.lifecycle
          }
        )
        args.setRead({ phase: 'ready', messages: cached.messages })
        args.lifecycle.replaceFromPagination(result.lifecycle, lifecycleRevision)
        args.setHasMore(cached.hasMore)
      })
      .catch(() => {})
      .finally(() => {
        if (args.epochRef.current === requestEpoch) {
          args.setLoadingEarlier(false)
        }
      })
  }, [args])
}
