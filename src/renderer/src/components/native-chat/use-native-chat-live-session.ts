import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  NATIVE_CHAT_SOURCE_PRIORITY,
  type NativeChatMessage
} from '../../../../shared/native-chat-types'
import type {
  NativeChatLiveSession,
  ReadState,
  UseNativeChatLiveSessionArgs
} from './native-chat-live-session-types'
export type { NativeChatLiveSession, ReadState, UseNativeChatLiveSessionArgs }
import { createNativeChatMerger, replaceList } from '../../../../shared/native-chat-merge'
import { mergeNativeChatLiveSession } from './native-chat-live-status'
import { createNativeChatStreamFrameConsumer } from './native-chat-stream-frame-consumer'
import { loadEarlierNativeChatPage, noteClaudeSessionPage } from './native-chat-earlier-page'
import { NATIVE_CHAT_INITIAL_LIMIT } from './native-chat-pagination'
import { getNativeChatSessionTransport } from './native-chat-session-transport'
import { useNativeChatTranscriptLifecycle } from './use-native-chat-transcript-lifecycle'
import { useNativeChatHookStatus } from './use-native-chat-hook-status'
import { useNativeChatAssembledMessages } from './use-native-chat-assembled-messages'
import { createNativeChatReadRetryTimer } from './native-chat-read-retry-timer'
import {
  openNativeChatTranscriptStream,
  nextNativeChatSubscriptionId
} from './native-chat-stream-teardown'
import { useNativeChatContextState } from './use-native-chat-context-state'

// Stable empty-base reference so a non-ready read doesn't churn the base axis.
const EMPTY_MESSAGES: readonly NativeChatMessage[] = []

// Why: a new session's transcript can take minutes to appear on disk (#8401).
// Only a guess at the flush delay — a host that reports the transcript pending
// overrides it outright. Exported for tests.
export const NOTFOUND_RETRY_WINDOW_MS = 60_000

/** True while no transcript read has settled — 'loading' and 'awaiting' alike.
 *  Consumers that must not act on `messages` as real history use this, not a
 *  bare `!== 'ready'`, which would also swallow the error surface. */
export function isNativeChatTranscriptUnsettled(phase: ReadState['phase']): boolean {
  return phase === 'loading' || phase === 'awaiting'
}

/** Streams a windowed transcript and live tail from the selected execution host. */
export function useNativeChatLiveSession(
  args: UseNativeChatLiveSessionArgs
): NativeChatLiveSession {
  const {
    paneKey,
    agent,
    sessionId,
    transcriptPath,
    cwd,
    managedAgentId,
    runtimeEnvironmentId,
    enabled = true
  } = args
  // Stable per owner id so a re-render without an owner flip keeps the same transport and doesn't re-subscribe.
  const transport = useMemo(
    () => getNativeChatSessionTransport(runtimeEnvironmentId ?? null),
    [runtimeEnvironmentId]
  )
  const readContext = useMemo(() => ({ cwd, managedAgentId }), [cwd, managedAgentId])
  const [read, setRead] = useState<ReadState>({ phase: 'loading' })
  const [hasMore, setHasMore] = useState(false)
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const [turnError, setTurnError] = useState<string | null>(null)
  const [liveProviderTurnId, setLiveProviderTurnId] = useState<string | null>(null)
  const [transcriptLifecycle, transcriptLifecycleControl] = useNativeChatTranscriptLifecycle()
  // The active read window; raised by loadEarlier to page in older history.
  const limitRef = useRef(NATIVE_CHAT_INITIAL_LIMIT)

  // Appended messages accumulate separately from the snapshot so pagination doesn't lose in-flight appends; merged by id and capped to the read window (#6).
  const [appended, setAppended] = useState<NativeChatMessage[]>([])
  // Id-dedup merger backing `appended`; caches the id→index map so each live frame costs O(incoming), not O(existing) (#18).
  const appendMergerRef = useRef<ReturnType<typeof createNativeChatMerger>>(undefined!)
  appendMergerRef.current ??= createNativeChatMerger(NATIVE_CHAT_SOURCE_PRIORITY)

  const [hookState, hookStateStartedAt, hookHasWorkingSubagents] = useNativeChatHookStatus(paneKey)

  const latestEnabled = useRef(enabled)
  // Fence late frames before passive cleanup closes the previous stream.
  useLayoutEffect(() => {
    latestEnabled.current = enabled
  }, [enabled])
  const latestSessionId = useRef<string | null>(sessionId)
  latestSessionId.current = sessionId
  // Tracks the current transport so a load-earlier resolve from a prior host is discarded after an owner flip (session id can stay the same).
  const latestTransport = useRef(transport)
  latestTransport.current = transport
  const transcriptEpochRef = useRef(0)
  const sourceKey = JSON.stringify([
    paneKey,
    runtimeEnvironmentId ?? null,
    agent,
    sessionId,
    transcriptPath ?? null,
    cwd ?? null
  ])
  const retainedSourceKeyRef = useRef(sourceKey)
  const { contextUsage, contextCompaction, receiveContext } = useNativeChatContextState(sourceKey)

  useEffect(() => {
    // Why: agent/path/owner rebinds can keep the same session; every source generation must invalidate pagination captured before it.
    transcriptEpochRef.current += 1
    setLoadingEarlier(false)
    setLiveProviderTurnId(null)
    const sourceChanged = retainedSourceKeyRef.current !== sourceKey
    retainedSourceKeyRef.current = sourceKey
    if (sourceChanged) {
      setTurnError(null)
    }
    if (!enabled) {
      if (sourceChanged) {
        limitRef.current = NATIVE_CHAT_INITIAL_LIMIT
        transcriptLifecycleControl.reset()
        setRead({ phase: 'loading' })
        replaceList(appendMergerRef.current, [])
        setAppended([])
        setHasMore(false)
      }
      return () => undefined
    }
    transcriptLifecycleControl.reset()
    if (!sessionId) {
      // No session id yet: surface live hook state on an empty transcript; backfills once the id arrives.
      setRead({ phase: 'ready', messages: [] })
      replaceList(appendMergerRef.current, [])
      setAppended([])
      setHasMore(false)
      return () => undefined
    }

    let cancelled = false
    // Set by the first authoritative frame so the readSession seed below can't clobber a live snapshot.
    let frameArrived = false
    // Set once the host reports no transcript on disk yet, which makes a notFound
    // read known-good news rather than a failure worth surfacing.
    let transcriptPending = false
    const retryTimer = createNativeChatReadRetryTimer()
    const retryStartedAt = Date.now()
    // Re-bound as a const: TS drops the `!sessionId` narrowing inside the hoisted nested function.
    const activeSessionId = sessionId
    // Why: a reveal re-reads the same source, so keep the window the user paged in; only a new source starts over.
    if (sourceChanged) {
      limitRef.current = NATIVE_CHAT_INITIAL_LIMIT
    }
    setRead({ phase: 'loading' })
    replaceList(appendMergerRef.current, [])
    setAppended([])
    setHasMore(false)

    // Independent initial seed in case subscribe never delivers a snapshot; applied only until an authoritative frame lands so a live snapshot wins.
    function loadSession(attempt: number): void {
      if (!latestEnabled.current || frameArrived || transcriptPending) {
        return
      }
      void transport
        .readSession(
          agent,
          activeSessionId,
          limitRef.current,
          transcriptPath ?? undefined,
          readContext
        )
        .then((result) => {
          if (cancelled || !latestEnabled.current || frameArrived) {
            return
          }
          if (result && 'error' in result) {
            if (result.notFound) {
              // The live stream owns recovery once it confirms the missing file;
              // an older host gets the bounded seed retry as its fallback.
              if (transcriptPending) {
                return
              }
              if (Date.now() - retryStartedAt < NOTFOUND_RETRY_WINDOW_MS) {
                retryTimer.schedule(attempt, () => loadSession(attempt + 1))
                return
              }
            }
            setRead({ phase: 'error', error: result.error })
            return
          }
          const messages = result?.messages ?? []
          transcriptLifecycleControl.replace(result?.lifecycle)
          setRead({ phase: 'ready', messages })
          noteClaudeSessionPage(limitRef, result, messages.length, setHasMore)
        })
        .catch((err: unknown) => {
          if (!cancelled && latestEnabled.current && !frameArrived) {
            setRead({ phase: 'error', error: err instanceof Error ? err.message : String(err) })
          }
        })
    }

    loadSession(0)

    const subscriptionId = nextNativeChatSubscriptionId()
    const closeStream = openNativeChatTranscriptStream(
      transport,
      {
        subscriptionId,
        agent,
        sessionId,
        transcriptPath: transcriptPath ?? undefined,
        cwd: cwd ?? undefined,
        managedAgentId: managedAgentId ?? undefined,
        limit: limitRef.current
      },
      createNativeChatStreamFrameConsumer({
        agent,
        active: () => !cancelled && latestEnabled.current,
        onSnapshot: () => {
          frameArrived = true
        },
        onPending: () => {
          transcriptPending = true
          retryTimer.cancel()
        },
        merger: appendMergerRef.current,
        limitRef,
        advanceEpoch: () => {
          transcriptEpochRef.current += 1
        },
        lifecycle: transcriptLifecycleControl,
        receiveContext,
        setRead,
        setAppended,
        setHasMore,
        setLoadingEarlier,
        setTurnError,
        setLiveProviderTurnId
      })
    )

    return () => {
      cancelled = true
      retryTimer.cancel()
      closeStream()
    }
    // `transport` identity changes on an owner flip, re-running this effect to re-subscribe against the new host.
  }, [
    agent,
    cwd,
    enabled,
    managedAgentId,
    sessionId,
    sourceKey,
    transcriptPath,
    transport,
    readContext,
    transcriptLifecycleControl,
    receiveContext
  ])

  const loadEarlier = useCallback(() => {
    loadEarlierNativeChatPage({
      agent,
      sessionId,
      transcriptPath,
      transport,
      context: readContext,
      hasMore,
      loadingEarlier,
      read,
      limit: limitRef,
      epoch: transcriptEpochRef,
      enabled: latestEnabled,
      latestSessionId,
      latestTransport,
      lifecycle: transcriptLifecycleControl,
      setRead,
      setHasMore,
      setLoadingEarlier
    })
  }, [
    agent,
    sessionId,
    transcriptPath,
    transport,
    readContext,
    hasMore,
    loadingEarlier,
    read,
    transcriptLifecycleControl
  ])

  // Computed outside the status memo so hookState churn (status-only) never re-runs the assembler.
  const baseMessages = read.phase === 'ready' ? read.messages : EMPTY_MESSAGES
  const { assembledMessages, normalizedMessages } = useNativeChatAssembledMessages({
    agent,
    sessionId,
    baseMessages,
    appended
  })

  return useMemo<NativeChatLiveSession>(() => {
    const session = mergeNativeChatLiveSession({
      messages: normalizedMessages,
      sessionId,
      agent,
      hookState,
      providerWorking: liveProviderTurnId !== null,
      stateStartedAt: hookStateStartedAt,
      transcriptLifecycle,
      statusTailMessage: assembledMessages.at(-1),
      hookHasWorkingSubagents,
      // Why: show live watcher-append content over a spinner/stale error (#8401), so overrides apply only when nothing is appended.
      loading: read.phase === 'loading' && appended.length === 0,
      ...(read.phase === 'error' && appended.length === 0 ? { error: read.error } : {})
    })
    return {
      ...session,
      contextUsage,
      contextCompaction,
      hasMore,
      loadingEarlier,
      loadEarlier,
      readPhase: read.phase,
      turnError
    }
  }, [
    normalizedMessages,
    assembledMessages,
    read,
    sessionId,
    agent,
    hookState,
    liveProviderTurnId,
    hookStateStartedAt,
    transcriptLifecycle,
    hookHasWorkingSubagents,
    hasMore,
    loadingEarlier,
    loadEarlier,
    appended,
    turnError,
    contextUsage,
    contextCompaction
  ])
}
