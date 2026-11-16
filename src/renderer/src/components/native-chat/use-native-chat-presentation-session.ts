import { useMemo } from 'react'
import type { NativeChatLiveSession } from './use-native-chat-live-session'
import {
  launchPromptAsMessage,
  pendingSendsAsMessages,
  type NativeChatPendingSend
} from './native-chat-pending'
import {
  applyCommandMarkerBoundaries,
  commandMarkersAsMessages,
  type NativeChatCommandMarker
} from './native-chat-command-marker'
import {
  deriveNativeChatStreamingText,
  nativeChatStreamingMessage
} from '../../../../shared/native-chat-streaming'

export function useNativeChatPresentationSession(args: {
  session: NativeChatLiveSession
  launchPrompt: Parameters<typeof launchPromptAsMessage>[0]
  commandMarkers: NativeChatCommandMarker[]
  pending: NativeChatPendingSend[]
  hookPreview: string | null | undefined
  liveWorking: boolean
  hookPreviewIsToolOutput: boolean
}): {
  sessionWithPending: NativeChatLiveSession
  sessionAfterCommandBoundaries: NativeChatLiveSession
  failedLaunchPromptMessageIds: Set<string> | undefined
} {
  const {
    session,
    launchPrompt,
    commandMarkers,
    pending,
    hookPreview,
    liveWorking,
    hookPreviewIsToolOutput
  } = args
  const launchPromptMessage = useMemo(
    () => launchPromptAsMessage(launchPrompt, session.messages),
    [launchPrompt, session.messages]
  )
  const sessionWithLaunchPrompt = useMemo(() => {
    if (!launchPromptMessage) {
      return session
    }
    return { ...session, messages: [...session.messages, launchPromptMessage] }
  }, [launchPromptMessage, session])
  const sessionAfterCommandBoundaries = useMemo(() => {
    const messages = applyCommandMarkerBoundaries(sessionWithLaunchPrompt.messages, commandMarkers)
    return messages === sessionWithLaunchPrompt.messages
      ? sessionWithLaunchPrompt
      : { ...sessionWithLaunchPrompt, messages }
  }, [sessionWithLaunchPrompt, commandMarkers])
  const failedLaunchPromptMessageIds = useMemo(() => {
    const id = launchPrompt?.failed ? launchPromptMessage?.id : null
    if (!id || !sessionAfterCommandBoundaries.messages.some((message) => message.id === id)) {
      return undefined
    }
    return new Set([id])
  }, [launchPrompt?.failed, launchPromptMessage?.id, sessionAfterCommandBoundaries.messages])
  const pendingMessages = useMemo(
    () => pendingSendsAsMessages(pending, sessionAfterCommandBoundaries.messages),
    [pending, sessionAfterCommandBoundaries.messages]
  )
  const streamingText = useMemo(
    () =>
      deriveNativeChatStreamingText({
        messages:
          pendingMessages.length > 0
            ? [...sessionAfterCommandBoundaries.messages, ...pendingMessages]
            : sessionAfterCommandBoundaries.messages,
        previewText: hookPreview,
        working: liveWorking,
        previewIsToolOutput: hookPreviewIsToolOutput
      }),
    [
      sessionAfterCommandBoundaries.messages,
      pendingMessages,
      hookPreview,
      liveWorking,
      hookPreviewIsToolOutput
    ]
  )
  const sessionWithPending = useMemo(() => {
    if (pending.length === 0 && commandMarkers.length === 0 && !streamingText) {
      return sessionAfterCommandBoundaries
    }
    return {
      ...sessionAfterCommandBoundaries,
      messages: [
        ...sessionAfterCommandBoundaries.messages,
        ...commandMarkersAsMessages(commandMarkers),
        ...(streamingText ? [nativeChatStreamingMessage(streamingText)] : []),
        ...pendingMessages
      ]
    }
  }, [sessionAfterCommandBoundaries, pending, pendingMessages, commandMarkers, streamingText])
  return { sessionWithPending, sessionAfterCommandBoundaries, failedLaunchPromptMessageIds }
}
