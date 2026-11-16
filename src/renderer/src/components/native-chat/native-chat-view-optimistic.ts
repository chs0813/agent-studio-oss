import type { NativeChatSession } from '../../../../shared/native-chat-types'
import {
  appendPendingSendCache,
  nextNativeChatPendingSendId,
  type NativeChatPendingSend
} from './native-chat-pending'
import { commandMarkersAsMessages } from './native-chat-command-marker'
import { nativeChatStreamingMessage } from '../../../../shared/native-chat-streaming'

export function addNativeChatOptimisticSend(args: {
  text: string
  imagePaths?: string[]
  session: NativeChatSession
  pendingScope: { paneKey: string; agent: NativeChatSession['agent'] }
  setWorkingInterrupted: (value: boolean) => void
  setPending: (value: NativeChatPendingSend[]) => void
}): string {
  args.setWorkingInterrupted(false)
  const sentAt = Date.now()
  const boundary = args.session.messages.at(-1)
  const entry: NativeChatPendingSend = {
    id: nextNativeChatPendingSendId(sentAt),
    text: args.text,
    sentAt,
    afterMessageId: boundary?.id ?? null,
    afterMessageTimestamp: boundary?.timestamp ?? null,
    ...(args.imagePaths ? { imagePaths: args.imagePaths } : {})
  }
  args.setPending(appendPendingSendCache(args.pendingScope, entry))
  return entry.id
}

export function appendNativeChatOptimisticMessages<T extends NativeChatSession>(
  session: T,
  pending: NativeChatPendingSend[],
  commandMarkers: Parameters<typeof commandMarkersAsMessages>[0],
  streamingText: string | null,
  pendingMessages: NativeChatSession['messages']
): T {
  if (pending.length === 0 && commandMarkers.length === 0 && !streamingText) {
    return session
  }
  return {
    ...session,
    messages: [
      ...session.messages,
      ...commandMarkersAsMessages(commandMarkers),
      ...(streamingText ? [nativeChatStreamingMessage(streamingText)] : []),
      ...pendingMessages
    ]
  } as T
}
