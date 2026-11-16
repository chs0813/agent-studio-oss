import type { StudioDirectoryGovernance } from '../../../shared/managed-agent-directory-types'
import { ModelTierTableWriteSchema } from '../../../shared/studio-model-tiers'

/** Replaces the whole tier table; the operator edits it, or the think tank approves a change. */
export function prepareModelTierWrite(
  value: unknown,
  current: StudioDirectoryGovernance
): StudioDirectoryGovernance {
  const { expectedRevision, table } = ModelTierTableWriteSchema.parse(value)
  if (current.revision !== expectedRevision) {
    throw new Error('managed_agent_directory_revision_conflict')
  }
  if (current.revision >= Number.MAX_SAFE_INTEGER) {
    throw new Error('managed_agent_directory_revision_exhausted')
  }
  return { ...current, revision: current.revision + 1, modelTiers: table }
}
