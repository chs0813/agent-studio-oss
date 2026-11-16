import { createHash } from 'node:crypto'
import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import type { StudioRuntimeEventStore } from '../studio-ops/studio-runtime-event-store'
import type { SessionOptionValue } from '../../shared/native-chat-session-options'

type Controls = Pick<NativeSessionAdapter, 'getSessionControls' | 'setSessionControl'>
const owners = new WeakMap<Controls, StudioSessionModelPolicy>()

export function registerStudioSessionModelPolicy(
  adapter: Controls,
  policy: StudioSessionModelPolicy
) {
  owners.set(adapter, policy)
}

export function prepareStudioSessionModel(
  binding: NativeSessionBinding,
  adapter: Controls,
  created = false
) {
  return owners.get(adapter)?.prepare(binding, adapter, created) ?? Promise.resolve(false)
}

export function setStudioSessionControl(
  binding: NativeSessionBinding,
  adapter: Controls,
  id: string,
  value: SessionOptionValue
) {
  const policy = owners.get(adapter)
  if (policy) {
    return policy.manual(binding, adapter, id, value)
  }
  if (!adapter.setSessionControl) {
    throw new Error('native_session_control_unsupported')
  }
  return adapter.setSessionControl(binding, id, value)
}

export async function readStudioSessionModel(binding: NativeSessionBinding, adapter: Controls) {
  return owners.get(adapter)?.read(binding, adapter) ?? { model: null, source: 'unknown' as const }
}

/** Provenance expires with WP6 evidence; missing evidence always preserves native choices. */
export class StudioSessionModelPolicy {
  private readonly pending = new Map<string, Promise<unknown>>()
  constructor(
    private readonly deps: {
      modelFor: (agentId: string) => string | null
      localAgent: (agentId: string) => boolean
      events: Pick<StudioRuntimeEventStore, 'latest' | 'append'>
    }
  ) {}

  private key(binding: NativeSessionBinding) {
    return `model:${createHash('sha256')
      .update(
        JSON.stringify([
          binding.agent,
          binding.managedAgentId,
          binding.sessionId,
          binding.cwd ?? null
        ])
      )
      .digest('hex')}`
  }

  private serial<T>(binding: NativeSessionBinding, action: () => Promise<T>): Promise<T> {
    const key = this.key(binding)
    const previous = this.pending.get(key) ?? Promise.resolve()
    const next = previous.catch(() => undefined).then(action)
    this.pending.set(key, next)
    void next
      .finally(() => {
        if (this.pending.get(key) === next) {
          this.pending.delete(key)
        }
      })
      .catch(() => undefined)
    return next
  }

  private record(binding: NativeSessionBinding, model: string, source: 'default' | 'manual') {
    this.deps.events.append(
      {
        kind: 'inspection',
        objectId: this.key(binding),
        agentId: binding.managedAgentId,
        sessionId: binding.sessionId,
        state: 'model_selected',
        level: 'info',
        modelSelection: { system: binding.agent, model, source }
      },
      false
    )
  }

  async read(binding: NativeSessionBinding, adapter: Controls) {
    const unknown = { model: null, source: 'unknown' as const }
    if (!binding.managedAgentId || !this.deps.localAgent(binding.managedAgentId)) {
      return unknown
    }
    try {
      const snapshot = await adapter.getSessionControls?.(binding)
      const option = snapshot?.options.find(
        (entry) => entry.id === 'model' || entry.category === 'model'
      )
      const model = option?.kind.type === 'select' ? (option.kind.currentValue ?? null) : null
      const evidence = this.deps.events.latest('inspection', this.key(binding))?.modelSelection
      return {
        model,
        source: evidence && evidence.model === model ? evidence.source : ('unknown' as const)
      }
    } catch {
      return unknown
    }
  }

  prepare(binding: NativeSessionBinding, adapter: Controls, created = false): Promise<boolean> {
    return this.serial(binding, async () => {
      const agentId = binding.managedAgentId
      if (
        !agentId ||
        !this.deps.localAgent(agentId) ||
        !adapter.getSessionControls ||
        !adapter.setSessionControl
      ) {
        return false
      }
      try {
        const evidence = this.deps.events.latest('inspection', this.key(binding))?.modelSelection
        if (evidence?.source === 'manual' || (!created && evidence?.source !== 'default')) {
          return false
        }
        const snapshot = await adapter.getSessionControls(binding)
        const option = snapshot.options.find(
          (entry) => entry.id === 'model' || entry.category === 'model'
        )
        if (option?.kind.type !== 'select' || !option.settable) {
          return false
        }
        const current = option.kind.currentValue
        if (created && current) {
          this.record(binding, current, 'default')
        }
        // Native aliases and out-of-band edits carry no reliable intent; retain the owner's value.
        if (!created && current !== evidence?.model) {
          return false
        }
        const model = this.deps.modelFor(agentId)
        if (!model) {
          return false
        }
        if (!option.kind.choices.some((choice) => choice.value === model)) {
          return false
        }
        if (current !== model) {
          await adapter.setSessionControl(binding, option.id, model)
        }
        if (created || current !== model) {
          this.record(binding, model, 'default')
        }
        return true
      } catch {
        return false
      }
    })
  }

  manual(binding: NativeSessionBinding, adapter: Controls, id: string, value: SessionOptionValue) {
    return this.serial(binding, async () => {
      if (!adapter.setSessionControl) {
        throw new Error('native_session_control_unsupported')
      }
      const snapshot = await adapter.getSessionControls?.(binding).catch(() => null)
      const option = snapshot?.options.find((entry) => entry.id === id)
      const result = await adapter.setSessionControl(binding, id, value)
      if (
        typeof value === 'string' &&
        (id === 'model' || option?.category === 'model') &&
        binding.managedAgentId &&
        this.deps.localAgent(binding.managedAgentId)
      ) {
        this.record(binding, value, 'manual')
      }
      return result
    })
  }
}
