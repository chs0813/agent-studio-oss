import type { Store } from '../persistence'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { StudioAgentActivitySnapshot } from '../../shared/studio-agent-activity'
import type {
  NativeSessionAdapter,
  NativeSessionExecutionState
} from '../../shared/native-session-adapter-types'
import { privateSessionBinding } from '../studio-staffing/studio-model-tier-sessions'
import { managedAgentWorkspaceHost } from '../native-session/managed-agent-workspace-host'
import {
  StudioAgentWorkspaceMigrationSchema,
  type StudioAgentWorkspaceMigrationResult
} from '../../shared/studio-agent-workspace-migration'
import {
  prepareStudioAgentWorkspace,
  type AgentWorkspacePreparationDeps
} from './studio-agent-workspace-preparation'

export type StudioAgentWorkspaceMigrationDeps = Omit<AgentWorkspacePreparationDeps, 'store'> & {
  store: AgentWorkspacePreparationDeps['store'] &
    Pick<Store, 'getManagedAgentInstances' | 'migrateManagedAgentWorkspace'>
  /** Reads current original execution owners; no caller-supplied idle claim is accepted. */
  assertCanChangeDefault: (agentId: string) => void
  inspectPrivateExecution?: (source: ManagedAgentInstance) => Promise<NativeSessionExecutionState>
}

export function assertStudioWorkspaceDefaultChangeAllowed(
  agentId: string,
  snapshot: Pick<StudioAgentActivitySnapshot, 'items' | 'unavailable'>,
  activeOperations: boolean,
  retainedStoppedRoomIds: ReadonlySet<string> = new Set()
): void {
  if (snapshot.unavailable) {
    throw new Error('studio_agent_workspace_activity_unavailable')
  }
  if (activeOperations) {
    throw new Error('studio_agent_workspace_active_operation')
  }
  if (
    snapshot.items.some((item) => {
      if (item.agentId !== agentId || item.state === 'done') {
        return false
      }
      // Only the future default changes; these stopped Room bindings and files stay in place.
      const retained =
        item.state === 'attention' &&
        (item.deliveryStatus === 'unknown' || item.deliveryStatus === 'held') &&
        item.where.kind === 'room' &&
        retainedStoppedRoomIds.has(item.where.roomId)
      return !retained
    })
  ) {
    throw new Error('studio_agent_workspace_not_idle')
  }
}

export async function inspectStudioWorkspacePrivateExecution(
  source: ManagedAgentInstance,
  adapters: ReadonlyMap<string, Pick<NativeSessionAdapter, 'inspectExecutionState'>>
): Promise<NativeSessionExecutionState> {
  const binding = privateSessionBinding(source)
  const adapter = adapters.get(source.system)
  if (!binding || !adapter?.inspectExecutionState) {
    throw new Error('studio_agent_workspace_execution_unverifiable')
  }
  return adapter.inspectExecutionState(binding)
}

/** Changes the default workspace only. Original Room bindings, transcripts and files remain owned in place. */
export async function migrateStudioAgentWorkspace(
  deps: StudioAgentWorkspaceMigrationDeps,
  input: unknown
): Promise<StudioAgentWorkspaceMigrationResult> {
  const request = StudioAgentWorkspaceMigrationSchema.parse(input)
  const directory = deps.store.getManagedAgentDirectory()
  if (directory.revision !== request.expectedRevision) {
    throw new Error('managed_agent_directory_revision_conflict')
  }
  const existing = deps.store.getManagedAgentInstances().find((row) => row.id === request.agentId)
  if (
    !existing ||
    existing.workspaceId !== request.source.workspaceId ||
    existing.workspacePath !== request.source.workspacePath ||
    managedAgentWorkspaceHost(existing.workspaceId, deps.store) !== request.source.hostId
  ) {
    throw new Error('studio_agent_workspace_source_changed')
  }
  if (existing.disabled) {
    throw new Error('studio_agent_disabled')
  }
  const source = structuredClone(existing)
  deps.assertCanChangeDefault(source.id)
  const inspectRetainedPrivate = async (): Promise<NativeSessionExecutionState | 'not_bound'> => {
    if (!source.providerSession) {
      return 'not_bound'
    }
    if (!deps.inspectPrivateExecution) {
      throw new Error('studio_agent_workspace_execution_unverifiable')
    }
    const state = await deps.inspectPrivateExecution(source)
    if (state === 'live') {
      throw new Error('studio_agent_workspace_execution_live')
    }
    return state
  }
  await inspectRetainedPrivate()
  const target = await prepareStudioAgentWorkspace(
    deps,
    {
      instance: source,
      assignments: directory.profiles.find((row) => row.agentId === source.id)?.assignments ?? []
    },
    request.workspacePreparation
  )
  const privateExecutionState = await inspectRetainedPrivate()
  deps.assertCanChangeDefault(source.id)
  // No await between the final original-owner activity check and the synchronous CAS.
  const instance = deps.store.migrateManagedAgentWorkspace({
    expectedRevision: request.expectedRevision,
    expectedHostId: request.source.hostId,
    source,
    target
  })
  return { instance, previousWorkspace: request.source, privateExecutionState }
}
