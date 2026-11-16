import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import type { RoomNativeContextResolver } from './room-v2-native-context'
import type { InheritRoomSessionOptions } from './room-v2-session-option-inheritance'

export type OpenRoomConversation = {
  binding: NativeSessionBinding
  adapter: NativeSessionAdapter
  runtimeSessionId: string
}

export type RoomV2NativeConversationDependencies = {
  adapters: ReadonlyMap<string, NativeSessionAdapter>
  /** Host-verified native owner and cwd, never renderer-supplied authority. */
  resolveContext: RoomNativeContextResolver
  prepareContext?: (agentId: string) => void | Promise<void>
  sessionModel?: (agentId: string) => string | null
  now?: () => Date
  createClaimId?: () => string
  toolsForConversation?: (roomId: string, agentId: string) => NativeSessionToolSet
  inheritSessionOptions?: InheritRoomSessionOptions
}

export function supportsExactRoomNativeTurn(adapter: NativeSessionAdapter | undefined): boolean {
  return (
    adapter?.turnCorrelation === 'provider' ||
    (adapter?.turnCorrelation === 'durable_history' && !!adapter.sendWithReceipt) ||
    (adapter?.turnCorrelation === 'session' &&
      adapter.exactSessionTurn === true &&
      !!adapter.sendWithReceipt)
  )
}
