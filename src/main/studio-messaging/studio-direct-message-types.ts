import type { StudioDirectMessage } from '../../shared/studio-direct-message'
import type {
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import type { StudioDirectMessageStore } from '../collaboration-kernel/studio-direct-message-store'
import type { StudioApprovalQueue } from './studio-approval-queue'
import type { StudioDirectMessageHost } from './studio-direct-message-host'

export type DirectMessageCaller = {
  agentId: string
  currentRoomId: string | null
  binding: NativeSessionBinding
  turnId: string
  isCurrent: () => boolean
}

export type StudioDirectMessageDependencies = {
  store: StudioDirectMessageStore
  host: Pick<
    StudioDirectMessageHost,
    | 'agent'
    | 'capability'
    | 'privateBinding'
    | 'send'
    | 'attempt'
    | 'release'
    | 'retry'
    | 'final'
    | 'subscribe'
    | 'close'
    | 'delivery'
  >
  approvals: Pick<StudioApprovalQueue, 'request' | 'decision'>
  homeRoom: (id: string) => string | null
  limit: () => number
  /** Pairs that skip the hourly cap: a manager and its own unit's members (reporting line). */
  exemptFromLimit?: (fromAgentId: string, toAgentId: string) => boolean
  subscribeApprovals: (listener: () => void) => () => void
  subscribeTick?: (listener: () => void) => () => void
  recordTaskStatus?: (row: StudioDirectMessage) => boolean
  /** Recipient session events; continuation turns of a request become follow-up replies. */
  subscribeSessionEvents?: (listener: (event: NativeSessionEvent) => void) => () => void
  now?: () => Date
}
