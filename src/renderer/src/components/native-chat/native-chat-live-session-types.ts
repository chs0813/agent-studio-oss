import type {
  AgentType,
  NativeChatMessage,
  NativeChatSession,
  NativeChatTurnLifecycle
} from '../../../../shared/native-chat-types'

export type UseNativeChatLiveSessionArgs = {
  paneKey: string
  agent: AgentType
  sessionId: string | null
  transcriptPath?: string | null
  cwd?: string | null
  managedAgentId?: string | null
  runtimeEnvironmentId?: string | null
  enabled?: boolean
}

export type ReadState =
  | { phase: 'loading' }
  | { phase: 'awaiting' }
  | { phase: 'ready'; messages: NativeChatMessage[] }
  | { phase: 'error'; error: string }

export type NativeChatLiveSession = NativeChatSession & {
  turnError?: string | null
  transcriptLifecycle?: NativeChatTurnLifecycle
  hasMore: boolean
  loadingEarlier: boolean
  loadEarlier: () => void
  readPhase: ReadState['phase']
}
