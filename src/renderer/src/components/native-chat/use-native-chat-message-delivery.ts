import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { translate } from '@/i18n/i18n'
import type { NativeChatMessage } from '../../../../shared/native-chat-types'
import type { NativeSessionBinding } from '../../../../shared/native-session-adapter-types'
import { nativeChatQueueNeedsReview } from '../../../../shared/native-chat-message-queue'
import { reviewQueuedMessageAgainstHistory } from '../../../../shared/native-chat-queue-review'
import type { NativeChatMessageQueueState } from './use-native-chat-message-queue'
import type { NativeChatLiveSession } from './use-native-chat-live-session'
import type { NativeChatComposerHandle } from './native-chat-composer-types'
import { markNativeChatModelUnavailable } from './native-chat-unavailable-models'
import {
  projectNativeChatQueueDelivery,
  withTranscriptDelivery,
  type NativeChatDeliveryAction,
  type NativeChatDeliveryCheck,
  type NativeChatMessageDelivery,
  type NativeChatQueuedEntry
} from './native-chat-message-delivery'
import { useNativeChatOlderPromptLookup } from './use-native-chat-older-prompt-lookup'

/** What 继续 drafts after a run that stopped (error or usage limit): carry on, not over. */
export function nativeChatFollowUpDraft(): string {
  return translate(
    'agentStudio.nativeQueue.delivery.followUpDraft',
    'The last run stopped before the task was finished (an error or the usage limit). Check what is already done and changed, do not start over, and carry on from where it stopped until the task is complete.'
  )
}

export type NativeChatDeliveryActionHandler = (
  messageId: string,
  action: NativeChatDeliveryAction
) => Promise<void>

function unwrap(result: { ok: true } | { ok: false; error: string }): void {
  if (!result.ok) {
    throw new Error(result.error)
  }
}

/**
 * The person's unsettled messages as bubbles with one status each, and what their actions do.
 * A message whose send result is unknown is checked against the original session in the
 * background; only what that check cannot prove is left for the person to decide.
 */
export function useNativeChatMessageDelivery(args: {
  binding: NativeSessionBinding | null
  queue: NativeChatMessageQueueState
  /** The conversation as drawn so far (transcript plus local echoes). */
  session: NativeChatLiveSession
  /** The transcript alone, which decides whether a sent message still needs its own bubble. */
  transcript: readonly NativeChatMessage[]
  failedLaunchPromptIds: ReadonlySet<string> | undefined
  turnError: string | null | undefined
  /** Takes an unsent message back for editing. */
  composerRef: RefObject<NativeChatComposerHandle | null>
}): {
  sessionWithDelivery: NativeChatLiveSession
  deliveryByMessageId: Map<string, NativeChatMessageDelivery>
  /** Messages waiting their turn, shown above the composer. */
  queued: NativeChatQueuedEntry[]
  onDeliveryAction: NativeChatDeliveryActionHandler
} {
  const { binding, queue, session, transcript, failedLaunchPromptIds, turnError, composerRef } =
    args
  const snapshot = queue.snapshot
  const [checks, setChecks] = useState<ReadonlyMap<string, NativeChatDeliveryCheck>>(new Map())
  const started = useRef(new Set<string>())

  const reviewIds = useMemo(
    () =>
      (snapshot?.items ?? []).filter((item) => nativeChatQueueNeedsReview(item)).map((i) => i.id),
    [snapshot]
  )
  useEffect(() => {
    if (!binding || reviewIds.length === 0) {
      return
    }
    const pending = reviewIds.filter((id) => !started.current.has(id))
    if (pending.length === 0) {
      return
    }
    pending.forEach((id) => started.current.add(id))
    const api = window.api.nativeChat
    const { agent, sessionId } = binding
    void api
      .readSession(agent, sessionId, 60, binding.transcriptPath ?? undefined, binding)
      .then(async (result) => {
        const history = 'messages' in result ? result.messages : null
        const unresolved: string[] = []
        for (const id of pending) {
          const item = snapshot?.items.find((entry) => entry.id === id)
          const verdict = reviewQueuedMessageAgainstHistory(item?.text ?? null, history).verdict
          if (verdict === 'completed') {
            unwrap(await api.resolveUnknown(agent, sessionId, id, 'completed', binding))
          } else {
            unresolved.push(id)
          }
        }
        return unresolved
      })
      .catch(() => pending)
      .then((unresolved) =>
        setChecks((previous) => {
          const next = new Map(previous)
          unresolved.forEach((id) => next.set(id, 'uncertain'))
          return next
        })
      )
  }, [binding, reviewIds, snapshot])

  const inOlderHistory = useNativeChatOlderPromptLookup(
    binding,
    snapshot,
    transcript,
    session.hasMore
  )
  const { messages, delivery, queued } = useMemo(
    () =>
      projectNativeChatQueueDelivery(snapshot, transcript, checks, session.hasMore, inOlderHistory),
    [snapshot, transcript, checks, session.hasMore, inOlderHistory]
  )

  const onAction = useCallback<NativeChatDeliveryActionHandler>(
    async (messageId, action) => {
      const entry =
        delivery.get(messageId) ?? queued.find((candidate) => candidate.id === messageId)?.delivery
      const item = snapshot?.items.find((candidate) => candidate.id === entry?.itemId)
      if (!binding || !entry || !item) {
        return
      }
      const api = window.api.nativeChat
      const { agent, sessionId } = binding
      const review = nativeChatQueueNeedsReview(item)
      const clearSession = async (): Promise<void> => {
        if (snapshot?.blockedReason === 'external_unknown') {
          unwrap(await api.resolveExternalUnknown(agent, sessionId, binding))
        }
      }
      // Leaving a message unsent: an unknown one is closed as interrupted, others cancelled.
      const drop = async (): Promise<void> => {
        if (review) {
          unwrap(await api.resolveUnknown(agent, sessionId, item.id, 'interrupted', binding))
          await clearSession()
        } else {
          unwrap(await api.cancelQueued(agent, sessionId, item.id, binding))
        }
      }
      switch (action) {
        case 'resend':
          if (review) {
            unwrap(await api.resolveUnknown(agent, sessionId, item.id, 'not_sent', binding))
            await clearSession()
          }
          unwrap(
            await api.retryQueued(agent, sessionId, item.id, {
              ...binding,
              ...(entry.resendRepeatsSideEffects ? { retryMode: 'new_attempt' as const } : {})
            })
          )
          return
        case 'edit':
          // The draft takes the text first, so a refused edit never loses the message.
          if (!composerRef.current?.replaceDraft(item.text)) {
            throw new Error('composer_unavailable')
          }
          await drop()
          return
        case 'delete':
          await drop()
          return
        case 'continue':
          await clearSession()
          return
        case 'follow_up':
          // The person reviews and sends it; the stopped item stays as the record of what ran.
          if (!composerRef.current?.replaceDraft(nativeChatFollowUpDraft())) {
            throw new Error('composer_unavailable')
          }
          return
        case 'steer':
          unwrap(await api.steerQueued(agent, sessionId, item.id, binding))
      }
    },
    [binding, composerRef, delivery, queued, snapshot]
  )

  const sessionWithDelivery = useMemo(
    () =>
      messages.length === 0
        ? session
        : { ...session, messages: [...session.messages, ...messages] },
    [messages, session]
  )
  const deliveryByMessageId = useMemo(
    () =>
      withTranscriptDelivery(
        delivery,
        sessionWithDelivery.messages,
        failedLaunchPromptIds,
        turnError
      ),
    [delivery, failedLaunchPromptIds, sessionWithDelivery.messages, turnError]
  )
  const model = binding?.model
  const refused = [...deliveryByMessageId.values()].some((d) => d.reason === 'model_unavailable')
  useEffect(() => {
    if (model && refused) {
      markNativeChatModelUnavailable(model)
    }
  }, [model, refused])
  return { sessionWithDelivery, deliveryByMessageId, queued, onDeliveryAction: onAction }
}
