import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import {
  isNativeChatModelOption,
  type SessionOptionDescriptor
} from '../../shared/native-chat-session-options'
import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import type {
  StudioAgentSessionSettings,
  StudioAgentSessionSettingsWrite
} from '../../shared/studio-agent-settings'
import { setStudioSessionControl } from './studio-session-model-policy'
import { privateSessionBinding } from './studio-model-tier-sessions'

type Controls = Pick<NativeSessionAdapter, 'getSessionControls' | 'setSessionControl'>

export type AgentSessionSettingsDependencies = {
  agents: () => readonly ManagedAgentInstance[]
  adapter: (system: string) => Controls | undefined
  roomBindings: (agentId: string) => NativeSessionBinding[]
  /** Keeps the pick for the Agent's sessions that do not exist yet. */
  chooseModel?: (agent: ManagedAgentInstance, model: string) => void
}

function select(options: readonly SessionOptionDescriptor[], lane: 'model' | 'effort') {
  const option = options.find((entry) =>
    lane === 'model'
      ? isNativeChatModelOption(entry)
      : entry.category === 'thought_level' || entry.id === 'thought_level'
  )
  return option?.kind.type === 'select' ? option : null
}

function choicesOf(option: ReturnType<typeof select>) {
  return option?.kind.type === 'select'
    ? option.kind.choices.map(({ value, label }) => ({ value: String(value), label }))
    : []
}

function currentOf(option: ReturnType<typeof select>): string | null {
  const value = option?.kind.type === 'select' ? option.kind.currentValue : undefined
  return typeof value === 'string' && value ? value : null
}

/**
 * Model and thinking level of an Agent whose system keeps them in its own native session
 * (Grok, Antigravity, Hermes…). They are read from, and written to, that session's picker, the
 * same one the chat composer shows, so both places always agree.
 */
export class StudioAgentSessionSettingsService {
  constructor(private readonly deps: AgentSessionSettingsDependencies) {}

  private target(agentId: string) {
    const agent = this.deps.agents().find((entry) => entry.id === agentId)
    const adapter = agent ? this.deps.adapter(agent.system) : undefined
    const own = agent ? privateSessionBinding(agent) : null
    const controls = adapter?.getSessionControls?.bind(adapter)
    return agent && adapter && controls ? { agent, adapter, controls, own } : null
  }

  /** Null when the Agent has no conversation yet, so there is no picker to read. */
  async read(agentId: string): Promise<StudioAgentSessionSettings | null> {
    const target = this.target(agentId)
    const binding = target?.own ?? (target ? this.deps.roomBindings(agentId)[0] : undefined)
    if (!target || !binding) {
      return null
    }
    const { options } = await target.controls({
      ...binding,
      managedAgentId: agentId
    })
    const model = select(options, 'model')
    const effort = select(options, 'effort')
    return {
      model: currentOf(model),
      effort: currentOf(effort),
      models: choicesOf(model),
      efforts: choicesOf(effort)
    }
  }

  /** Puts the Agent's own conversation and its Room conversations on the chosen values. */
  async save(write: StudioAgentSessionSettingsWrite): Promise<number> {
    const target = this.target(write.agentId)
    if (!target) {
      throw new Error('studio_agent_settings_unavailable')
    }
    const bindings = [
      ...(target.own ? [target.own] : []),
      ...this.deps.roomBindings(write.agentId)
    ].map((binding) => ({ ...binding, managedAgentId: write.agentId }))
    let failed = 0
    for (const binding of bindings) {
      try {
        // Effort choices depend on the model, so each lane reads the picker afresh.
        for (const [lane, value] of [
          ['model', write.model],
          ['effort', write.effort]
        ] as const) {
          const { options } = await target.controls(binding)
          const option = select(options, lane)
          if (value && option?.settable && currentOf(option) !== value) {
            await setStudioSessionControl(binding, target.adapter, option.id, value)
          }
        }
      } catch {
        // A busy or unreachable conversation keeps its values; the others still change.
        failed += 1
      }
    }
    if (write.model) {
      this.deps.chooseModel?.(target.agent, write.model)
    }
    return failed
  }
}
