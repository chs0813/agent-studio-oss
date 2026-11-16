import { z } from 'zod'
import type { Store } from '../persistence'
import { StudioAgentWorkspaceRequestSchema } from '../../shared/studio-agent-workspace'
import {
  prepareStudioAgentWorkspace,
  type AgentWorkspacePreparationDeps
} from './studio-agent-workspace-preparation'

const requestSchema = z
  .object({ workspacePreparation: StudioAgentWorkspaceRequestSchema.optional() })
  .passthrough()
type CreationDeps = Omit<AgentWorkspacePreparationDeps, 'store'> & {
  store: AgentWorkspacePreparationDeps['store'] &
    Pick<Store, 'previewManagedAgentCreation' | 'createManagedAgentWithProfile'>
}

/** Validate the original creation contract before preparing filesystem state. */
export async function createStudioAgentWithWorkspace(deps: CreationDeps, input: unknown) {
  const { workspacePreparation, ...creation } = requestSchema.parse(input)
  if (!workspacePreparation) {
    return deps.store.createManagedAgentWithProfile(creation)
  }
  const validated = deps.store.previewManagedAgentCreation(creation)
  const target = await prepareStudioAgentWorkspace(deps, validated, workspacePreparation)
  return deps.store.createManagedAgentWithProfile({
    ...validated,
    instance: { ...validated.instance, ...target }
  })
}
