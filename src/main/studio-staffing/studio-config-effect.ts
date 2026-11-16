import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { tierModel, type ModelTier } from '../../shared/studio-model-tiers'
import {
  evaluateTierEffect,
  type StudioTierEffect,
  type StudioTierExpectation
} from '../../shared/studio-config-effect'
import type { StudioModelObservation } from '../../shared/studio-model-observation'
import type { StudioRuntimeEventStore } from '../studio-ops/studio-runtime-event-store'

const objectId = (agentId: string) => `config-tier:${agentId}`

/**
 * Read-back for an Agent's model tier. The expectation is what Studio's normal setting path
 * last wrote, kept as a runtime event; the saved value is the directory; the runtime value is
 * what the Agent's sessions actually ran. A saved tier that departs from the expectation raises
 * one drift alert per departure.
 */
export class StudioConfigEffect {
  constructor(
    private readonly deps: {
      events: Pick<StudioRuntimeEventStore, 'append' | 'latest'>
      directory: () => ManagedAgentDirectorySnapshot
      agents: () => readonly ManagedAgentInstance[]
      observations: (agentId: string) => Promise<StudioModelObservation[]>
      now?: () => Date
    }
  ) {}

  /** Called by the staffing owner and the operator's profile editor when they write a tier. */
  expectTier(agentId: string, tier: ModelTier | null): void {
    const agent = this.deps.agents().find((entry) => entry.id === agentId)
    const model =
      agent && tier ? tierModel(this.deps.directory().modelTiers, agent.system, tier) : null
    this.deps.events.append(
      {
        kind: 'organization',
        level: 'info',
        objectId: objectId(agentId),
        agentId,
        state: `expected:${tier ?? 'none'}`,
        ...(agent && model
          ? { modelSelection: { system: agent.system, model, source: 'manual' as const } }
          : {}),
        at: (this.deps.now?.() ?? new Date()).toISOString()
      },
      false
    )
  }

  expectation(agentId: string): StudioTierExpectation | null {
    const event = this.deps.events.latest('organization', objectId(agentId))
    const tier = event?.state.startsWith('expected:') ? event.state.slice('expected:'.length) : null
    if (tier !== 'strong' && tier !== 'standard' && tier !== 'light') {
      return null
    }
    return { tier, model: event?.modelSelection?.model ?? null, at: event?.at ?? '' }
  }

  private saved(agentId: string) {
    const directory = this.deps.directory()
    const agent = this.deps.agents().find((entry) => entry.id === agentId)
    const tier = directory.profiles.find((entry) => entry.agentId === agentId)?.modelTier ?? null
    return {
      tier,
      model: tier && agent ? tierModel(directory.modelTiers, agent.system, tier) : null
    }
  }

  async read(agentId: string): Promise<StudioTierEffect> {
    const effect = evaluateTierEffect({
      agentId,
      expected: this.expectation(agentId),
      saved: this.saved(agentId),
      observations: await this.deps.observations(agentId)
    })
    this.alert(effect)
    return effect
  }

  /** Directory changed: compare every expectation with the saved value; no session reads. */
  checkDrift(): void {
    for (const agent of this.deps.agents()) {
      const expected = this.expectation(agent.id)
      if (expected) {
        this.alert(
          evaluateTierEffect({
            agentId: agent.id,
            expected,
            saved: this.saved(agent.id),
            observations: []
          })
        )
      }
    }
  }

  private alert(effect: StudioTierEffect): void {
    this.deps.events.append({
      kind: 'alert',
      level: effect.state === 'drift' ? 'warn' : 'info',
      objectId: `config-drift:${effect.agentId}`,
      agentId: effect.agentId,
      state: effect.state === 'drift' ? 'config_drift' : 'config_consistent',
      reason: effect.state === 'drift' ? `model_tier:${effect.saved.tier ?? 'none'}` : null
    })
  }
}
