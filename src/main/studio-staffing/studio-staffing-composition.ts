import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import type { StudioTicketStore } from '../collaboration-kernel/studio-ticket-store'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import type { StudioTicketService } from '../studio-tickets/studio-ticket-service'
import {
  agentRoomBindings,
  StudioModelTierSessions,
  type ModelTierSessionDependencies
} from './studio-model-tier-sessions'
import { StudioStaffingRequests } from './studio-staffing-requests'
import { StudioConfigEffect } from './studio-config-effect'
import { StudioAgentSessionSettingsService } from './studio-agent-session-settings'
import {
  registerStudioAgentModelChoices,
  StudioAgentModelChoices
} from './studio-agent-model-choice'
import { onStudioTierWritten } from './studio-tier-write-signal'
import {
  registerStudioSessionModelPolicy,
  StudioSessionModelPolicy
} from './studio-session-model-policy'
import { RUNTIME_SYSTEM_LABELS } from '../../shared/session-runtime-types'

type DirectoryStore = {
  getManagedAgentInstances(): ManagedAgentInstance[]
  getManagedAgentDirectory(): ManagedAgentDirectorySnapshot
  saveManagedAgentProfile?(value: unknown): ManagedAgentDirectorySnapshot
  saveManagedAgentModelTiers?(value: unknown): ManagedAgentDirectorySnapshot
  onManagedAgentDirectoryChanged?(listener: () => void): unknown
}

/**
 * Model tiers and the efficiency department's staffing requests ride on the ticket service, beside
 * proposals and hires: they need the same think tank and the same directory.
 */
export function composeStudioStaffing(
  tickets: StudioTicketService,
  ticketStore: StudioTicketStore,
  repository: RoomV2Repository,
  store: DirectoryStore,
  adapter: (system: string) => NativeSessionAdapter | undefined,
  localAgent: (agentId: string) => boolean = () => false,
  renewSession?: ModelTierSessionDependencies['renewSession']
): void {
  const modelChoices = new StudioAgentModelChoices(repository.runtimeEvents)
  registerStudioAgentModelChoices(modelChoices)
  const modelTiers = new StudioModelTierSessions({
    agents: () => store.getManagedAgentInstances(),
    agentModel: (agentId, system) => modelChoices.chosen(agentId, system),
    directory: () => store.getManagedAgentDirectory(),
    adapter,
    roomBindings: (agentId) => agentRoomBindings(repository, agentId),
    localAgent,
    renewSession
  })
  const policy = new StudioSessionModelPolicy({
    modelFor: (agentId) => modelTiers.modelFor(agentId),
    localAgent,
    events: repository.runtimeEvents
  })
  for (const system of Object.keys(RUNTIME_SYSTEM_LABELS)) {
    const native = adapter(system)
    if (native) {
      registerStudioSessionModelPolicy(native, policy)
    }
  }
  tickets.modelTiers = modelTiers
  tickets.agentSessionSettings = new StudioAgentSessionSettingsService({
    agents: () => store.getManagedAgentInstances(),
    adapter,
    roomBindings: (agentId) => agentRoomBindings(repository, agentId),
    chooseModel: (agent, model) => modelChoices.choose(agent, model)
  })
  const configEffect = new StudioConfigEffect({
    events: repository.runtimeEvents,
    directory: () => store.getManagedAgentDirectory(),
    agents: () => store.getManagedAgentInstances(),
    observations: (agentId) => modelTiers.observations(agentId)
  })
  tickets.configEffect = configEffect
  onStudioTierWritten((agentId, tier) => {
    modelChoices.clear(agentId)
    configEffect.expectTier(agentId, tier)
  })
  // After the write's own expectation is recorded, so a legitimate change never reads as drift.
  store.onManagedAgentDirectoryChanged?.(() => queueMicrotask(() => configEffect.checkDrift()))
  const saveProfile = store.saveManagedAgentProfile?.bind(store)
  const saveModelTiers = store.saveManagedAgentModelTiers?.bind(store)
  if (!tickets.requests || !saveProfile || !saveModelTiers) {
    return
  }
  tickets.staffing = new StudioStaffingRequests({
    requests: tickets.requests,
    store: ticketStore,
    tickets,
    agents: () => store.getManagedAgentInstances(),
    directory: () => store.getManagedAgentDirectory(),
    saveProfile,
    saveModelTiers,
    onTierSet: (agentId, tier) => {
      modelChoices.clear(agentId)
      configEffect.expectTier(agentId, tier)
    }
  })
  tickets.staffing.approvalPort = tickets.requests.approvalPort
}
