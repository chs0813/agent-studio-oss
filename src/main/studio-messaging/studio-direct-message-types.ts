import type { StudioDirectMessage } from '../../shared/studio-direct-message'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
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
  >
  approvals: Pick<StudioApprovalQueue, 'request' | 'decision'>
  homeRoom: (id: string) => string | null
  limit: () => number
  subscribeApprovals: (listener: () => void) => () => void
  subscribeTick?: (listener: () => void) => () => void
  recordTaskStatus?: (row: StudioDirectMessage) => boolean
  now?: () => Date
}
