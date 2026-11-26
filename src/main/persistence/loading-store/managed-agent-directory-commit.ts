import type { PersistedState } from '../../../shared/persisted-state-types'
import type { ManagedAgentInstance } from '../../../shared/managed-agent-types'
import {
  StudioDirectoryGovernanceSchema,
  type StudioDirectoryGovernance
} from '../../../shared/managed-agent-directory-types'
import { assertDirectoryStructure } from '../../../shared/managed-agent-structure-validation'
import { writeRoutineAutomations } from '../../automations/routine-automation-persistence'
import type { AutomationStorageAuthority } from '../scheduling-automations/automation-owner-projection'
import { withoutRetiredRoleRules } from './studio-approval-policy-roles'
import { withOneSeatPerAgent } from './studio-agent-seating'

/** Directory CAS validation and automation changes commit or roll back together. */
export function commitManagedAgentDirectory(
  state: PersistedState,
  written: StudioDirectoryGovernance,
  callbacks: {
    automationStorageAuthority?: AutomationStorageAuthority
    scheduleSave: () => void
    flushOrThrow: () => void
  },
  agents?: ManagedAgentInstance[]
): void {
  // Every directory write passes here, so a removed post never leaves its approval rule behind
  // and an Agent never ends up seated in two units.
  const next = withoutRetiredRoleRules(
    withOneSeatPerAgent(written, state.studioDirectoryGovernance)
  )
  assertDirectoryStructure(next)
  if (!StudioDirectoryGovernanceSchema.safeParse(next).success) {
    throw new Error('managed_agent_directory_capacity_exceeded')
  }
  const previousDirectory = state.studioDirectoryGovernance
  const previousAgents = state.managedAgentInstances
  const previousAutomations = state.automations
  const previousRuns = state.automationRuns
  try {
    state.studioDirectoryGovernance = writeRoutineAutomations(
      {
        state: state,
        storageAuthority: callbacks.automationStorageAuthority ?? 'desktop',
        flush: () => {},
        recordCreated: () => {}
      },
      next
    )
    if (agents) {
      state.managedAgentInstances = agents
    }
    callbacks.scheduleSave()
    callbacks.flushOrThrow()
  } catch (error) {
    state.studioDirectoryGovernance = previousDirectory
    state.managedAgentInstances = previousAgents
    state.automations = previousAutomations
    state.automationRuns = previousRuns
    throw error
  }
}
