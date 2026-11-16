import type {
  AgentType,
  NativeChatMessage,
  NativeChatTurnLifecycle
} from '../../shared/native-chat-types'
import { resolveNativeChatTranscriptAgent } from '../../shared/native-chat-agent-support'
import {
  readIncrementalTranscriptMessages,
  type IncrementalTranscriptState
} from './transcript-incremental-reader'
import { enrichGrokTranscriptTimestamps } from './transcript-grok-update-timestamps'
import { projectCodexTranscriptMessages } from './codex-transcript-message-projection'
import type { NativeChatLineDecoder } from './transcript-tail-reader'
import type { SubscribeNativeChatTranscriptArgs } from './transcript-watch-contract'

type TranscriptWatchMessageEmitterArgs = {
  agent: AgentType
  filePath: string
  state: IncrementalTranscriptState
  decode: NativeChatLineDecoder
  decodeLifecycle?: (line: string, fallbackId: string) => NativeChatTurnLifecycle | null
  onAppend: SubscribeNativeChatTranscriptArgs['onAppend']
  isClosed: () => boolean
  signal: AbortSignal
}

export function createTranscriptWatchMessageEmitter(args: TranscriptWatchMessageEmitterArgs): {
  enrichMessages: (messages: NativeChatMessage[]) => Promise<NativeChatMessage[]>
  readAndEmitAppends: () => Promise<void>
  resetProjection: () => void
} {
  const transcriptAgent = resolveNativeChatTranscriptAgent(args.agent)
  const enrichGrok = transcriptAgent === 'grok'
  let codexFirstUserObserved = false
  const enrichMessages = async (messages: NativeChatMessage[]): Promise<NativeChatMessage[]> => {
    if (enrichGrok) {
      return enrichGrokTranscriptTimestamps(args.filePath, messages)
    }
    if (transcriptAgent !== 'codex') {
      return messages
    }
    const projected = projectCodexTranscriptMessages(
      messages,
      args.filePath,
      !codexFirstUserObserved
    )
    codexFirstUserObserved ||= messages.some(
      (message) => message.role === 'user' && message.source === 'transcript'
    )
    return projected
  }

  const readAndEmitAppends = async (): Promise<void> => {
    let lifecycle: NativeChatTurnLifecycle | undefined
    const remaining = await readIncrementalTranscriptMessages(
      args.filePath,
      args.state,
      args.decode,
      enrichGrok || transcriptAgent === 'codex'
        ? undefined
        : (messages) => {
            if (!args.isClosed()) {
              args.onAppend(messages)
            }
          },
      args.decodeLifecycle,
      (nextLifecycle) => {
        lifecycle = nextLifecycle
      },
      args.signal
    )
    const messages = await enrichMessages(remaining)
    if (!args.isClosed() && (messages.length > 0 || lifecycle)) {
      args.onAppend(messages, lifecycle)
    }
  }

  return {
    enrichMessages,
    readAndEmitAppends,
    resetProjection: () => {
      codexFirstUserObserved = false
    }
  }
}
