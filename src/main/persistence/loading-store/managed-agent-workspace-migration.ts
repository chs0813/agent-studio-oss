import { isDeepStrictEqual } from 'node:util'
import type { StudioAgentWorkspaceMigrationCommit } from '../../../shared/studio-agent-workspace-migration'
import type { ManagedAgentPersistence } from './managed-agent-persistence'

/** Runs synchronously inside the original directory owner, including its durable instance commit. */
export function commitManagedAgentWorkspaceMigration(
  revision: number,
  agents: Pick<ManagedAgentPersistence, 'getInstances' | 'update'>,
  input: StudioAgentWorkspaceMigrationCommit
) {
  if (revision !== input.expectedRevision) {
    throw new Error('managed_agent_directory_revision_conflict')
  }
  const current = agents.getInstances().find((row) => row.id === input.source.id)
  if (!current || !isDeepStrictEqual(current, input.source)) {
    throw new Error('studio_agent_workspace_source_changed')
  }
  const migrated = agents.update(current.id, input.target)
  if (!migrated) {
    throw new Error('studio_agent_workspace_source_changed')
  }
  return migrated
}
