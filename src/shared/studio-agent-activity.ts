import type { NativeSessionBinding } from './native-session-adapter-types'
import type { StudioDirectMessageOrigin } from './studio-direct-message'

export type StudioAgentActivityLocation =
  | { kind: 'room'; roomId: string; title: string }
  | { kind: 'session'; sessionId: string; title: string; binding: NativeSessionBinding }
  | {
      kind: 'terminal'
      title: string
      connectionId: string | null
      tabId: string
      worktreeId: string
      paneKey: string
    }

/** A presentation of owner records, never a second execution-status authority. */
export type StudioAgentActivity = {
  agentId: string
  directMessage?: StudioDirectMessageOrigin
  state: 'working' | 'attention' | 'queued' | 'done' | 'unverifiable'
  deliveryStatus?: 'held' | 'unknown'
  reasonCode?: string
  /** Only an owner-reported model, never an Agent tier or configured default. */
  model?: string
  modelReportedAt?: string
  attentionId?: string
  quotaResetAt?: string
  where: StudioAgentActivityLocation
  /** Owner-observed execution activity, absent when evidence is unavailable. */
  lastActivityAt?: string
  since: string
}

/** Work running in a conversation that has no managed Agent; never an Agent row. */
/** `sessionId` lets the session list mark the conversation itself; absent from older hosts. */
export type StudioUnmanagedRunning = { system: string; key: string; sessionId?: string }

export type StudioAgentActivitySnapshot = {
  revision: number
  items: StudioAgentActivity[]
  /** Absent from older hosts. */
  unmanagedRunning?: StudioUnmanagedRunning[]
  unavailable: boolean
}

export type StudioAgentActivityApi = {
  getSnapshot(): Promise<StudioAgentActivitySnapshot>
  onChanged(listener: (snapshot: StudioAgentActivitySnapshot) => void): () => void
}
