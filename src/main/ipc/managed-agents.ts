import { signalStudioProfileWrite } from '../studio-staffing/studio-tier-write-signal'
import { requireTrustedBrowserRenderer } from './browser-renderer-trust'
import { STUDIO_WORKSPACE_SYSTEMS } from '../../shared/studio-agent-workspace'
import { studioPermissionCatalog } from '../studio-messaging/studio-permission-catalog'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { StudioAgentWorkspacePreview } from '../../shared/studio-agent-workspace'
import type { StudioAgentWorkspaceMigrationResult } from '../../shared/studio-agent-workspace-migration'
import { BrowserWindow, ipcMain } from 'electron'
import type { Store } from '../persistence'
import { resolveInstalledWorkBuddyRuntime } from '../native-session/workbuddy-installed-runtime'
import { listWorkBuddyExperts } from '../role-library/workbuddy-expert-catalog'
import { retireRoomSession } from './managed-agent-room-session-retirement'
import { deleteManagedAgent } from './managed-agent-deletion'
import {
  projectManagedAgentAccess,
  type ManagedAgentAccessSources
} from './managed-agent-access-projection'

/** Main-owned RPC boundary for durable Studio Agent identities. */
export function registerManagedAgentHandlers(
  store: Pick<
    Store,
    | 'getManagedAgentInstances'
    | 'upsertManagedAgentInstance'
    | 'updateManagedAgentInstance'
    | 'importManagedAgentInstances'
    | 'getManagedAgentDirectory'
    | 'saveManagedAgentProfile'
    | 'saveManagedAgentRole'
    | 'saveManagedAgentOrganization'
    | 'saveManagedAgentStructure'
    | 'createManagedAgentWithProfile'
    | 'deleteManagedAgent'
  > &
    Partial<
      Pick<
        Store,
        | 'onManagedAgentDirectoryChanged'
        | 'saveManagedAgentRoleTemplate'
        | 'saveStudioApprovalPolicy'
      >
    >,
  accessSources?: ManagedAgentAccessSources,
  createWithWorkspace?: (value: unknown) => Promise<ManagedAgentInstance>,
  previewWorkspace?: (value: unknown) => Promise<StudioAgentWorkspacePreview | null>,
  migrateWorkspace?: (value: unknown) => Promise<StudioAgentWorkspaceMigrationResult>
): void {
  store.onManagedAgentDirectoryChanged?.(() => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
        window.webContents.send('managedAgents:directoryChanged')
      }
    }
  })
  ipcMain.handle('managedAgents:list', () => store.getManagedAgentInstances())
  ipcMain.handle('managedAgents:permissionCatalog', (event) => {
    requireTrustedBrowserRenderer(event)
    return studioPermissionCatalog(accessSources ? [...accessSources.adapters] : [])
  })
  ipcMain.handle('managedAgents:directory', () => ({
    ...store.getManagedAgentDirectory(),
    codexReadOnlyAtCreation: true,
    ...(createWithWorkspace ? { studioWorkspaceSystems: STUDIO_WORKSPACE_SYSTEMS } : {}),
    ...(accessSources
      ? {
          access: projectManagedAgentAccess(store.getManagedAgentInstances(), accessSources)
        }
      : {})
  }))
  ipcMain.handle('managedAgents:saveOrganization', (event, value: unknown) => {
    requireTrustedBrowserRenderer(event)
    return store.saveManagedAgentOrganization(value)
  })
  ipcMain.handle('managedAgents:saveStructure', (event, value: unknown) => {
    requireTrustedBrowserRenderer(event)
    return store.saveManagedAgentStructure(value)
  })
  ipcMain.handle('managedAgents:saveProfile', (event, value: unknown) => {
    requireTrustedBrowserRenderer(event)
    const saved = store.saveManagedAgentProfile(value)
    signalStudioProfileWrite(value)
    return saved
  })
  ipcMain.handle('managedAgents:saveRole', (event, value: unknown) => {
    requireTrustedBrowserRenderer(event)
    return store.saveManagedAgentRole(value)
  })
  ipcMain.handle('managedAgents:saveRoleTemplate', (event, value: unknown) => {
    requireTrustedBrowserRenderer(event)
    if (!store.saveManagedAgentRoleTemplate) {
      throw new Error('role_library_unavailable')
    }
    return store.saveManagedAgentRoleTemplate(value)
  })
  ipcMain.handle('managedAgents:saveApprovalPolicy', (event, value: unknown) => {
    requireTrustedBrowserRenderer(event)
    if (!store.saveStudioApprovalPolicy) {
      throw new Error('studio_approval_policy_unavailable')
    }
    const events = accessSources?.roomV2?.repository.runtimeEvents
    if (!events) {
      throw new Error('studio_approval_policy_audit_unavailable')
    }
    const before = store.getManagedAgentDirectory()
    const after = store.saveStudioApprovalPolicy(value)
    if (!after.approvalPolicy) {
      throw new Error('studio_approval_policy_snapshot_missing')
    }
    try {
      const event = events.append(
        {
          kind: 'approval',
          objectId: 'studio:approval-policy',
          state: 'policy_updated',
          level: 'info',
          approvalPolicyChange: {
            actor: 'operator',
            beforeRevision: before.revision,
            afterRevision: after.revision,
            ...(before.approvalPolicy ? { before: before.approvalPolicy } : {}),
            after: after.approvalPolicy
          }
        },
        false
      )
      if (!event) {
        throw new Error('studio_approval_policy_audit_write_failed')
      }
    } catch {
      throw new Error(
        'studio_approval_policy_committed_audit_failed: refresh the directory; do not repeat the write'
      )
    }
    return after
  })
  // Read-only: WorkBuddy's installed experts, offered for import into the role library.
  ipcMain.handle('managedAgents:workbuddyExperts', () =>
    resolveInstalledWorkBuddyRuntime().then(
      (runtime) => listWorkBuddyExperts(runtime.providerHome),
      () => []
    )
  )
  ipcMain.handle('managedAgents:createWithProfile', (event, value: unknown) => {
    requireTrustedBrowserRenderer(event)
    if (createWithWorkspace) {
      return createWithWorkspace(value)
    }
    return store.createManagedAgentWithProfile(value)
  })
  ipcMain.handle('managedAgents:previewWorkspace', (event, value: unknown) => {
    requireTrustedBrowserRenderer(event)
    if (!previewWorkspace) {
      throw new Error('studio_workspace_preview_unavailable')
    }
    return previewWorkspace(value)
  })
  ipcMain.handle('managedAgents:migrateWorkspace', (event, value: unknown) => {
    requireTrustedBrowserRenderer(event)
    if (!migrateWorkspace) {
      throw new Error('studio_workspace_migration_unavailable')
    }
    return migrateWorkspace(value)
  })
  // Retiring a left or archived Room's session is the operator's choice, made from the Agent's page.
  ipcMain.handle('managedAgents:retireRoomSession', (event, value: unknown) => {
    requireTrustedBrowserRenderer(event)
    const repository = accessSources?.roomV2?.repository
    if (!repository) {
      throw new Error('studio_room_session_unavailable')
    }
    return retireRoomSession(repository, value)
  })
  // Deleting is final, so it takes a disabled Agent and the operator's explicit confirmation.
  ipcMain.handle('managedAgents:delete', (event, value: unknown) => {
    requireTrustedBrowserRenderer(event)
    return deleteManagedAgent(
      {
        instances: () => store.getManagedAgentInstances(),
        removeFromDirectory: (agentId) => store.deleteManagedAgent(agentId),
        rooms: () =>
          accessSources?.roomV2?.getStatus().ready === true
            ? accessSources.roomV2.repository
            : null,
        now: () => new Date()
      },
      value
    )
  })
  ipcMain.handle('managedAgents:import', (_event, instances: unknown) =>
    store.importManagedAgentInstances(instances)
  )

  ipcMain.handle('managedAgents:upsert', (_event, instance: unknown) =>
    store.upsertManagedAgentInstance(instance)
  )

  ipcMain.handle(
    'managedAgents:update',
    (event, args: { id?: unknown; updates?: unknown } | undefined) => {
      const updates = args?.updates
      if (
        updates &&
        typeof updates === 'object' &&
        ('workspaceId' in updates || 'workspacePath' in updates)
      ) {
        requireTrustedBrowserRenderer(event)
        throw new Error('studio_workspace_migration_required')
      }
      return store.updateManagedAgentInstance(args?.id, updates)
    }
  )
}
