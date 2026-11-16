import type {
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import type { NativeChatTurnLifecycle } from '../../shared/native-chat-types'

/** A turn silent for this long is no longer reported to a newly opened view. */
const ACTIVE_TURN_SILENCE_LIMIT_MS = 10 * 60_000

type ActiveTurn = { lifecycle: NativeChatTurnLifecycle; lastEventAt: number }

function turnKey(binding: Pick<NativeSessionBinding, 'agent' | 'sessionId' | 'agentInstanceId'>) {
  return [binding.agent, binding.agentInstanceId ?? '', binding.sessionId].join('\0')
}

/**
 * Remembers which provider turns are running so a view that subscribes mid-turn
 * learns it at once.
 *
 * Why: provider-transport chats learn "working" only from live lifecycle events,
 * and a subscription opened mid-turn waited for the provider's next event (a long
 * tool call can be silent for minutes) before showing any progress.
 */
export class NativeChatActiveTurnRegistry {
  private readonly turns = new Map<string, ActiveTurn>()

  constructor(private readonly now: () => number = Date.now) {}

  observe(event: NativeSessionEvent): void {
    const key = turnKey(event.binding)
    const lifecycle = event.lifecycle
    if (lifecycle?.state === 'working') {
      const current = this.turns.get(key)
      this.turns.set(key, {
        // Keep the first working timestamp so the replayed elapsed time is the turn's.
        lifecycle: current?.lifecycle.turnId === lifecycle.turnId ? current.lifecycle : lifecycle,
        lastEventAt: this.now()
      })
      return
    }
    if (lifecycle?.state === 'completed' || lifecycle?.state === 'interrupted') {
      this.turns.delete(key)
      return
    }
    const current = this.turns.get(key)
    if (current) {
      current.lastEventAt = this.now()
    }
  }

  /** Records the event and reports whether the binding started or stopped working. */
  observeActivity(event: NativeSessionEvent): boolean {
    const wasWorking = Boolean(this.active(event.binding))
    this.observe(event)
    return wasWorking !== Boolean(this.active(event.binding))
  }

  active(binding: Pick<NativeSessionBinding, 'agent' | 'sessionId' | 'agentInstanceId'>) {
    const key = turnKey(binding)
    const current = this.turns.get(key)
    if (!current) {
      return null
    }
    if (this.now() - current.lastEventAt > ACTIVE_TURN_SILENCE_LIMIT_MS) {
      this.turns.delete(key)
      return null
    }
    return current.lifecycle
  }
}
