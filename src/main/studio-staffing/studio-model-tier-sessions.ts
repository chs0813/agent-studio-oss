import { normalizeGrokSessionModel } from '../native-session/grok-session-cwd'
import { normalizeAgentProviderSession } from '../../shared/agent-session-resume'
import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { SessionOptionDescriptor } from '../../shared/native-chat-session-options'
import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import type { SystemModelChoices } from '../../shared/studio-model-tiers'
import { studioAgentModelDefault } from '../../shared/studio-agent-model-default'
import { roomMemberSessionBinding } from '../room-v2/room-v2-member-session'
import { prepareStudioSessionModel, readStudioSessionModel } from './studio-session-model-policy'
import type { StudioModelObservation } from '../../shared/studio-model-observation'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'

/** Only the model picker of a system's sessions is used. */
type ModelControls = Pick<
  NativeSessionAdapter,
  | 'getSessionControls'
  | 'setSessionControl'
  | 'getRuntimeFacts'
  | 'listModelChoices'
  | 'inspectExecutionState'
>

export type ModelTierSessionDependencies = {
  agents: () => readonly ManagedAgentInstance[]
  directory: () => ManagedAgentDirectorySnapshot
  adapter: (system: string) => ModelControls | undefined
  /** The Agent's own conversation in each Room it belongs to, where one exists yet. */
  roomBindings: (agentId: string) => NativeSessionBinding[]
  localAgent?: (agentId: string) => boolean
  renewSession?: (binding: NativeSessionBinding, model: string) => Promise<boolean>
  /** The model the operator picked for this Agent itself; it outranks the tier. */
  agentModel?: (agentId: string, system: string) => string | null
}

/** The Agent's private native session, when it has one yet. */
export function privateSessionBinding(agent: ManagedAgentInstance): NativeSessionBinding | null {
  const session = normalizeAgentProviderSession(agent.providerSession)
  if (!session) {
    return null
  }
  return {
    agent: agent.system,
    sessionId: session.id,
    managedAgentId: agent.id,
    ...(agent.workspacePath ? { cwd: agent.workspacePath } : {}),
    ...(session.transcriptPath ? { transcriptPath: session.transcriptPath } : {})
  }
}

/** The Agent's conversation in each Room it is an active member of, once that conversation exists. */
export function agentRoomBindings(
  repository: Pick<
    RoomV2Repository,
    'listRooms' | 'listMembers' | 'getConversationBinding' | 'getConversationCreation'
  >,
  agentId: string
): NativeSessionBinding[] {
  return repository
    .listRooms()
    .filter((room) =>
      repository
        .listMembers(room.id)
        .some((member) => member.agentId === agentId && member.status === 'active')
    )
    .flatMap((room) => roomMemberSessionBinding(repository, room.id, agentId) ?? [])
}

function modelOption(options: readonly SessionOptionDescriptor[]) {
  const option = options.find((entry) => entry.id === 'model' || entry.category === 'model')
  return option?.kind.type === 'select' && option.settable ? option : null
}

/** Uses the native picker; only sessions with verified default provenance follow tier changes. */
export class StudioModelTierSessions {
  constructor(private readonly deps: ModelTierSessionDependencies) {}

  /** The model the operator picked for this Agent, else the one its tier names, else null. */
  modelFor(agentId: string): string | null {
    const agent = this.deps.agents().find((entry) => entry.id === agentId)
    if (!agent) {
      return null
    }
    return (
      this.deps.agentModel?.(agent.id, agent.system) ??
      studioAgentModelDefault(this.deps.directory(), agent).model
    )
  }

  /** Applies only to confirmed followers; legacy/manual selections remain with the native owner. */
  async apply(agentId: string): Promise<{ model: string | null; sessions: number }> {
    const agent = this.deps.agents().find((entry) => entry.id === agentId)
    const model = this.modelFor(agentId)
    const adapter = agent ? this.deps.adapter(agent.system) : undefined
    if (!agent || !model || !adapter) {
      return { model, sessions: 0 }
    }
    const own = privateSessionBinding(agent)
    const bindings = [...(own ? [own] : []), ...this.deps.roomBindings(agentId)]
    let sessions = 0
    for (const binding of bindings) {
      const managed = { ...binding, managedAgentId: agentId }
      if (
        (await prepareStudioSessionModel(managed, adapter)) ||
        (await this.reconcileIdle(managed))
      ) {
        sessions += 1
      }
    }
    return { model, sessions }
  }

  onIdle(binding?: NativeSessionBinding): void {
    if (binding) {
      void this.reconcileIdle(binding).catch(() =>
        console.error('[studio-model-tier] idle renewal failed')
      )
    }
  }

  /** Immutable native model selections move to a fresh session only after the old turn exits. */
  async reconcileIdle(binding: NativeSessionBinding): Promise<boolean> {
    const id = binding.managedAgentId
    const model = id ? this.modelFor(id) : null
    const adapter = this.deps.adapter(binding.agent)
    if (!id || !model || !this.deps.localAgent?.(id) || !adapter || !this.deps.renewSession) {
      return false
    }
    if ((await adapter.inspectExecutionState?.(binding)) !== 'exited') {
      return false
    }
    const snapshot = await adapter.getSessionControls?.(binding)
    const option = snapshot?.options.find(
      (entry) => entry.id === 'model' || entry.category === 'model'
    )
    if (option?.settable) {
      return false
    }
    const current =
      (option?.kind.type === 'select' ? option.kind.currentValue : null) ??
      snapshot?.reportedModel?.id ??
      adapter.getRuntimeFacts?.(binding.sessionId)?.model
    const sameModel =
      binding.agent === 'grok'
        ? normalizeGrokSessionModel(current) === normalizeGrokSessionModel(model)
        : current === model
    if (!current || sameModel) {
      return false
    }
    if ((await adapter.inspectExecutionState?.(binding)) !== 'exited') {
      return false
    }
    return this.deps.renewSession(binding, model)
  }

  /** A new conversation with nothing to inherit starts on the Agent's tier model. */
  async applyToBinding(
    agentId: string,
    binding: NativeSessionBinding,
    adapter: ModelControls
  ): Promise<boolean> {
    return prepareStudioSessionModel({ ...binding, managedAgentId: agentId }, adapter, true)
  }

  async observations(agentId: string): Promise<StudioModelObservation[]> {
    const agent = this.deps.agents().find((entry) => entry.id === agentId)
    const adapter = agent ? this.deps.adapter(agent.system) : undefined
    if (!agent || !adapter || !this.deps.localAgent?.(agentId)) {
      return []
    }
    const own = privateSessionBinding(agent)
    return Promise.all(
      [
        ...(own ? [{ binding: own, scope: 'private' as const }] : []),
        ...this.deps.roomBindings(agentId).map((binding) => ({ binding, scope: 'room' as const }))
      ].map(async ({ binding, scope }) => ({
        sessionId: binding.sessionId,
        scope,
        ...(await readStudioSessionModel({ ...binding, managedAgentId: agentId }, adapter)),
        lastExecutionModel:
          this.deps.adapter(agent.system)?.getRuntimeFacts?.(binding.sessionId)
            ?.lastExecutionModel ?? null
      }))
    )
  }

  /** The models each system offers, read from one existing Agent of that system. */
  async choices(): Promise<SystemModelChoices> {
    const result: SystemModelChoices = {}
    for (const agent of this.deps.agents()) {
      const binding = privateSessionBinding(agent)
      const adapter = this.deps.adapter(agent.system)
      if (result[agent.system] || !binding || !adapter?.getSessionControls) {
        continue
      }
      try {
        const option = modelOption((await adapter.getSessionControls(binding)).options)
        if (option?.kind.type === 'select' && option.kind.choices.length > 0) {
          result[agent.system] = option.kind.choices.map(({ value, label }) => ({ value, label }))
        }
      } catch {
        // An unreachable session says nothing about the system's models; try the next Agent.
      }
    }
    // Why: a system nobody has chatted with has no session to ask, but its provider can still
    // list its models, so the table is not empty until a first chat.
    for (const system of this.deps.directory().roleTemplateSystems ?? []) {
      if (result[system]) {
        continue
      }
      try {
        const listed = await this.deps.adapter(system)?.listModelChoices?.()
        if (listed && listed.length > 0) {
          result[system] = listed
        }
      } catch {
        // The provider cannot be asked right now; the panel keeps explaining how to list it.
      }
    }
    return result
  }
}
