import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { NativeSessionExecutionState } from '../../shared/native-session-adapter-types'
import type { StudioAgentWorkspaceMigrationResult } from '../../shared/studio-agent-workspace-migration'
import type { Store } from '../persistence'
import { migrateStudioAgentWorkspace } from './studio-agent-workspace-migration'
import type { AgentWorkspacePreparationDeps } from './studio-agent-workspace-preparation'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { StudioFolderWorkspaceStore } from './studio-folder-workspaces'
import { createStudioAgentWithWorkspace } from './studio-agent-creation'
import { StudioPermanentWorktrees } from './studio-permanent-worktrees'
import { studioHostWorkspaces } from './studio-host-workspaces'
import { studioLocalFilesystem } from './studio-local-filesystem'
import { previewStudioAgentWorkspace } from './studio-agent-workspace-preview'

type CreationDeps = Parameters<typeof createStudioAgentWithWorkspace>[0]
type WorktreeDeps = ConstructorParameters<typeof StudioPermanentWorktrees>[0]
export type StudioAgentCreationSource = CreationDeps['store'] &
  Omit<WorktreeDeps['store'], 'getWorktreeMeta'> &
  StudioFolderWorkspaceStore
type Runtime = Partial<
  Pick<
    OrcaRuntimeService,
    'createManagedWorktree' | 'listDetectedManagedWorktrees' | 'waitForManagedWorktreeSetup'
  >
>
type Creator = (value: unknown) => Promise<ManagedAgentInstance>
type Owner = {
  create: Creator
  preview: (value: unknown) => ReturnType<typeof previewStudioAgentWorkspace>
  preparation: AgentWorkspacePreparationDeps
}
const owners = new WeakMap<object, WeakMap<object, Owner>>()

/** The window and headless orchestration consumers share the same main creation owner. */
export function studioAgentCreationOwner(
  source: Partial<StudioAgentCreationSource>,
  runtime: Runtime
): Creator | null {
  return workspaceOwner(source, runtime)?.create ?? null
}

export function studioAgentWorkspacePreviewOwner(
  source: Partial<StudioAgentCreationSource>,
  runtime: Runtime
) {
  return workspaceOwner(source, runtime)?.preview ?? null
}

/** Reuses the same registered directory/worktree owners as creation; never opens a Store. */
export function studioAgentWorkspaceMigrationOwner(
  source: Partial<StudioAgentCreationSource> &
    Partial<Pick<Store, 'getManagedAgentInstances' | 'migrateManagedAgentWorkspace'>>,
  runtime: Runtime,
  assertCanChangeDefault: (agentId: string) => void,
  inspectPrivateExecution: (source: ManagedAgentInstance) => Promise<NativeSessionExecutionState>
): ((value: unknown) => Promise<StudioAgentWorkspaceMigrationResult>) | null {
  const owner = workspaceOwner(source, runtime)
  const { getManagedAgentInstances, migrateManagedAgentWorkspace } = source
  if (!owner || !getManagedAgentInstances || !migrateManagedAgentWorkspace) {
    return null
  }
  return (value) =>
    migrateStudioAgentWorkspace(
      {
        ...owner.preparation,
        store: {
          ...owner.preparation.store,
          getManagedAgentInstances: getManagedAgentInstances.bind(source),
          migrateManagedAgentWorkspace: migrateManagedAgentWorkspace.bind(source)
        },
        assertCanChangeDefault,
        inspectPrivateExecution
      },
      value
    )
}

function workspaceOwner(
  source: Partial<StudioAgentCreationSource>,
  runtime: Runtime
): Owner | null {
  const existing = owners.get(source)?.get(runtime)
  if (existing) {
    return existing
  }
  const {
    previewManagedAgentCreation,
    createManagedAgentWithProfile,
    getManagedAgentDirectory,
    getRepos,
    getFolderWorkspaces,
    getProjectGroups,
    getWorktreeMeta,
    setWorktreeMeta,
    getAllWorktreeMetaForHost
  } = source
  if (
    !previewManagedAgentCreation ||
    !createManagedAgentWithProfile ||
    !getManagedAgentDirectory ||
    !getRepos ||
    !getFolderWorkspaces ||
    !getProjectGroups ||
    !getWorktreeMeta ||
    !setWorktreeMeta ||
    !getAllWorktreeMetaForHost
  ) {
    return null
  }
  if (
    !source.createProjectGroup ||
    !source.createFolderWorkspace ||
    !source.updateFolderWorkspace
  ) {
    return null
  }
  const store = {
    previewManagedAgentCreation: previewManagedAgentCreation.bind(source),
    createManagedAgentWithProfile: createManagedAgentWithProfile.bind(source),
    getManagedAgentDirectory: getManagedAgentDirectory.bind(source),
    getRepos: getRepos.bind(source),
    getFolderWorkspaces: getFolderWorkspaces.bind(source),
    getProjectGroups: getProjectGroups.bind(source),
    getWorktreeMeta: getWorktreeMeta.bind(source),
    setWorktreeMeta: setWorktreeMeta.bind(source),
    getAllWorktreeMetaForHost: getAllWorktreeMetaForHost.bind(source)
  }
  const worktrees = new StudioPermanentWorktrees({
    filesystem: studioLocalFilesystem,
    store: {
      ...store,
      getWorktreeMeta: (id) => getAllWorktreeMetaForHost.call(source, 'local')[id]
    },
    runtime: {
      createManagedWorktree: (request, location) => {
        if (!runtime.createManagedWorktree) {
          throw new Error('studio_worktree_creation_unavailable')
        }
        return runtime.createManagedWorktree(request, location)
      },
      listDetectedManagedWorktrees: (...args) => {
        if (!runtime.listDetectedManagedWorktrees) {
          throw new Error('studio_worktree_catalog_unverifiable')
        }
        return runtime.listDetectedManagedWorktrees(...args)
      },
      waitForManagedWorktreeSetup: (id) => {
        if (!runtime.waitForManagedWorktreeSetup) {
          throw new Error('studio_worktree_setup_unverifiable')
        }
        return runtime.waitForManagedWorktreeSetup(id)
      }
    }
  })
  const deps = {
    store,
    worktrees,
    workspaces: (hostId: string) => {
      const context = studioHostWorkspaces(source, hostId)
      if (!context) {
        throw new Error('studio_workspace_catalog_unavailable')
      }
      return context
    }
  }
  const owner: Owner = {
    preparation: deps,
    create: (value) => createStudioAgentWithWorkspace(deps, value),
    preview: (value) => previewStudioAgentWorkspace(deps, value)
  }
  const byRuntime = owners.get(source) ?? new WeakMap<object, Owner>()
  byRuntime.set(runtime, owner)
  owners.set(source, byRuntime)
  return owner
}
