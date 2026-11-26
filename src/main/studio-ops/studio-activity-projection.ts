import {
  nativeChatQueueScopeKey,
  type NativeChatQueueSnapshot
} from '../../shared/native-chat-message-queue'
import type { StudioAgentActivity } from '../../shared/studio-agent-activity'
import { projectNativeChatQueueSnapshot } from '../native-chat/native-chat-queue-activity'
import { claimNativeChatSessionsForAgents } from '../native-chat/native-chat-session-agent-claim'
import {
  readStudioAgentActivityCandidates,
  resolveActivitySource,
  type StudioActivityLoad
} from './studio-agent-activity'
import type { StudioStatusFlushReasons, StudioStatusReason } from './studio-status-refresh'

function emptyReasons(): StudioStatusFlushReasons {
  return { hooks: false, queue: false, rooms: null }
}

function sessionKey(activity: StudioAgentActivity): string | null {
  return activity.where.kind === 'session'
    ? nativeChatQueueScopeKey({ hostKey: 'local', binding: activity.where.binding })
    : null
}

export type StudioActivityRead = {
  projection: StudioActivityProjection
  reasons: StudioStatusFlushReasons | null
}

/**
 * One handler owns its snapshot. A queue window replaces the scopes that emitted,
 * using the snapshot already loaded for that scope. It does not read the queue table.
 */
export class StudioActivityProjection {
  private roomRows: StudioAgentActivity[] = []
  private sessionRows = new Map<string, StudioAgentActivity>()
  private hookRows: StudioAgentActivity[] = []
  private seeded = false
  private memo: StudioAgentActivity[] | null = null
  private appliedReasons: StudioStatusFlushReasons | null = null
  private pending: StudioStatusFlushReasons = emptyReasons()
  private patches = new Map<string, NativeChatQueueSnapshot>()

  note(reason: StudioStatusReason = 'global'): void {
    this.memo = null
    this.appliedReasons = null
    if (reason === 'global') {
      this.pending = { hooks: true, queue: true, rooms: 'all' }
      this.patches.clear()
      return
    }
    if (reason === 'hooks') {
      this.pending.hooks = true
      return
    }
    if (reason === 'queue') {
      this.pending.queue = true
      return
    }
    if (this.pending.rooms === 'all') {
      return
    }
    const rooms = this.pending.rooms ?? new Set<string>()
    rooms.add(reason.roomId)
    this.pending.rooms = rooms
  }

  noteQueue(snapshot?: NativeChatQueueSnapshot): void {
    this.note('queue')
    if (!snapshot) {
      return
    }
    this.patches.set(nativeChatQueueScopeKey(snapshot), snapshot)
  }

  /** Null before the first complete read, so that read stays a full snapshot. */
  takeReasons(): StudioStatusFlushReasons | null {
    if (!this.seeded) {
      return null
    }
    const reasons = this.pending
    this.pending = emptyReasons()
    return reasons
  }

  collect(
    load: StudioActivityLoad,
    reasons: StudioStatusFlushReasons | null
  ): StudioAgentActivity[] {
    if (this.memo && reasons && reasons === this.appliedReasons) {
      return this.memo
    }
    if (this.memo && reasons && !reasons.hooks && !reasons.queue && !reasons.rooms) {
      return this.memo
    }
    const value = this.rebuild(load, reasons)
    this.appliedReasons = reasons
    this.memo = value
    return value
  }

  private remember(candidates: readonly StudioAgentActivity[]): void {
    this.roomRows = candidates.filter((item) => item.where.kind === 'room')
    this.sessionRows = new Map()
    for (const item of candidates) {
      const key = sessionKey(item)
      if (key) {
        this.sessionRows.set(key, item)
      }
    }
    this.hookRows = candidates.filter((item) => item.where.kind === 'terminal')
    this.seeded = true
  }

  private rebuild(
    load: StudioActivityLoad,
    reasons: StudioStatusFlushReasons | null
  ): StudioAgentActivity[] {
    const queuedPatch = reasons?.queue === true && this.patches.size > 0
    if (!reasons || !this.seeded || reasons.rooms === 'all' || (reasons.queue && !queuedPatch)) {
      const value = readStudioAgentActivityCandidates({
        rooms: resolveActivitySource(load.rooms),
        agents: resolveActivitySource(load.agents),
        queue: resolveActivitySource(load.queue),
        hooks: resolveActivitySource(load.hooks)
      })
      this.remember(value)
      this.patches.clear()
      return value
    }
    if (reasons.rooms instanceof Set) {
      const roomIds = reasons.rooms
      const rooms = resolveActivitySource(load.rooms)
      if (rooms) {
        const scoped = {
          ...rooms,
          listRooms: () => rooms.listRooms().filter((room) => roomIds.has(room.id))
        }
        const partial = readStudioAgentActivityCandidates({
          rooms: scoped,
          agents: resolveActivitySource(load.agents),
          queue: [],
          hooks: []
        })
        this.roomRows = [
          ...this.roomRows.filter(
            (item) => item.where.kind === 'room' && !roomIds.has(item.where.roomId)
          ),
          ...partial.filter((item) => item.where.kind === 'room')
        ]
      }
    }
    if (queuedPatch) {
      const claim = claimNativeChatSessionsForAgents(resolveActivitySource(load.agents))
      for (const snapshot of this.patches.values()) {
        const next = projectNativeChatQueueSnapshot(snapshot, claim)
        if (next) {
          this.sessionRows.set(nativeChatQueueScopeKey(snapshot), next)
        }
      }
      this.patches.clear()
    }
    if (reasons.hooks) {
      this.hookRows = readStudioAgentActivityCandidates({
        rooms: null,
        agents: resolveActivitySource(load.agents),
        queue: [],
        hooks: resolveActivitySource(load.hooks)
      }).filter((item) => item.where.kind === 'terminal')
    }
    return [...this.roomRows, ...Array.from(this.sessionRows.values()), ...this.hookRows]
  }
}
