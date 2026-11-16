import type {
  NativeSessionAdapter,
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import type { NativeSessionApprovalInboxSnapshot } from '../../shared/native-session-controls'

/** References only: the provider owner retains and settles every original request. */
export class NativeSessionApprovalInbox {
  private readonly bindings = new Map<string, NativeSessionBinding>()

  constructor(private readonly adapters: ReadonlyMap<string, NativeSessionAdapter>) {}

  pendingBindings(): NativeSessionBinding[] {
    return structuredClone([...this.bindings.values()])
  }

  observe(event: NativeSessionEvent): void {
    if (!event.controlsChanged || event.awaitingApproval === undefined) {
      return
    }
    const key = JSON.stringify([
      event.binding.agent,
      event.binding.sessionId,
      event.binding.agentInstanceId ?? null
    ])
    if (event.awaitingApproval) {
      this.bindings.set(key, event.binding)
    } else {
      this.bindings.delete(key)
    }
  }

  async read(): Promise<NativeSessionApprovalInboxSnapshot> {
    const groups = await Promise.all(
      [...this.bindings].map(
        async ([key, binding]): Promise<NativeSessionApprovalInboxSnapshot> => {
          try {
            const controls = await this.adapters.get(binding.agent)?.getSessionControls?.(binding)
            if (this.bindings.get(key) !== binding) {
              return { items: [], unavailableBindings: [] }
            }
            return controls
              ? {
                  items: controls.approvals.map((approval) => ({ binding, approval })),
                  unavailableBindings: []
                }
              : { items: [], unavailableBindings: [binding] }
          } catch {
            return {
              items: [],
              unavailableBindings: this.bindings.get(key) === binding ? [binding] : []
            }
          }
        }
      )
    )
    return {
      items: groups.flatMap((group) => group.items),
      unavailableBindings: groups.flatMap((group) => group.unavailableBindings)
    }
  }
}
