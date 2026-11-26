import type { CustomRoleTemplateWrite } from '../../shared/role-library'
import type { StudioPermissionCatalogEntry } from '../../shared/studio-role-permissions'
import type {
  StudioAgentWorkspaceMigration,
  StudioAgentWorkspaceMigrationResult
} from '../../shared/studio-agent-workspace-migration'
import type {
  ManagedAgentInstance,
  ManagedAgentInstanceUpdate
} from '../../shared/managed-agent-types'
import type {
  ManagedAgentDirectorySnapshot,
  ManagedAgentProfileWrite,
  ManagedAgentRoleWrite,
  ManagedAgentStructureWrite,
  ManagedAgentCreateWithProfile
} from '../../shared/managed-agent-directory-types'
import type { ManagedAgentOrganizationWrite } from '../../shared/managed-agent-organization-types'
import type { ModelTierTable, SystemModelChoices } from '../../shared/studio-model-tiers'
import type {
  StudioAgentSettings,
  StudioAgentSettingsSystem,
  StudioAgentSettingsWrite,
  StudioAgentSessionSettings,
  StudioAgentSessionSettingsWrite
} from '../../shared/studio-agent-settings'
import type { WorkBuddyExpert } from '../../shared/workbuddy-expert'
import type { StudioApprovalPolicyWrite } from '../../shared/studio-approval-policy'
import type {
  StudioAgentWorkspacePreview,
  StudioAgentWorkspacePreviewRequest
} from '../../shared/studio-agent-workspace'
import type { StudioModelObservation } from '../../shared/studio-model-observation'
import type { StudioTierEffect } from '../../shared/studio-config-effect'

export type ManagedAgentsApi = {
  permissionCatalog?: () => Promise<StudioPermissionCatalogEntry[]>
  /** Move every Agent seated in a project department to the project's directory. */
  bindProjectDirectory?: (value: { unitId: string }) => Promise<{
    bound: string[]
    failed: { agentId: string; reason: string }[]
  }>
  migrateWorkspace?: (
    value: StudioAgentWorkspaceMigration
  ) => Promise<StudioAgentWorkspaceMigrationResult>
  /** Forget the session an Agent still has in a Room it left or that was archived. */
  retireRoomSession?: (value: {
    agentId: string
    roomId: string
  }) => Promise<{ sessionRef: string }>
  /** Delete a disabled Agent for good; Room history stays, its workspace folder is left alone. */
  deleteAgent?: (value: { agentId: string }) => Promise<{
    agentId: string
    roomsLeft: number
    sessionsRetired: number
    workspacePath: string | null
  }>
  onDirectoryChanged?: (listener: () => void) => () => void
  saveStructure?: (value: ManagedAgentStructureWrite) => Promise<ManagedAgentDirectorySnapshot>
  saveApprovalPolicy?: (value: StudioApprovalPolicyWrite) => Promise<ManagedAgentDirectorySnapshot>
  getDirectory: () => Promise<ManagedAgentDirectorySnapshot>
  saveOrganization?: (
    value: ManagedAgentOrganizationWrite
  ) => Promise<ManagedAgentDirectorySnapshot>
  saveProfile: (value: ManagedAgentProfileWrite) => Promise<ManagedAgentDirectorySnapshot>
  saveRole: (value: ManagedAgentRoleWrite) => Promise<ManagedAgentDirectorySnapshot>
  saveRoleTemplate?: (value: CustomRoleTemplateWrite) => Promise<ManagedAgentDirectorySnapshot>
  /** WorkBuddy's installed experts, for importing into the role library. */
  workbuddyExperts?: () => Promise<WorkBuddyExpert[]>
  /** The models each system offers, for filling the tier table. */
  modelTierChoices?: () => Promise<SystemModelChoices>
  modelObservations?: (agentId: string) => Promise<StudioModelObservation[]>
  /** Saved `agent:<id>:model`, or null when the Agent has no saved model. */
  savedModel?: (agentId: string) => Promise<string | null>
  /** The Agent's model, thinking level and permission, shared by all its sessions. */
  agentSettings?: (
    agentId: string,
    system: StudioAgentSettingsSystem
  ) => Promise<StudioAgentSettings>
  saveAgentSettings?: (write: StudioAgentSettingsWrite) => Promise<StudioAgentSettings>
  /** Other systems: the model and thinking level in the Agent's native session picker. */
  agentSessionSettings?: (agentId: string) => Promise<StudioAgentSessionSettings | null>
  /** Resolves with how many of the Agent's conversations could not be changed. */
  saveAgentSessionSettings?: (write: StudioAgentSessionSettingsWrite) => Promise<number>
  /** Expected, saved and actually-run tier with its effect state (saved … drift). */
  configEffect?: (agentId: string) => Promise<StudioTierEffect>
  clearPostModelOverrides?: (input: {
    roleId: string
    expectedRevision: number
  }) => Promise<{ cleared: number; failed: boolean }>
  saveModelTiers?: (value: {
    expectedRevision: number
    table: ModelTierTable
  }) => Promise<ManagedAgentDirectorySnapshot>
  /** Put the Agent's current sessions on its tier's model. */
  applyModelTier?: (agentId: string) => Promise<{ model: string | null; sessions: number }>
  createWithProfile: (value: ManagedAgentCreateWithProfile) => Promise<ManagedAgentInstance>
  previewWorkspace?: (
    value: StudioAgentWorkspacePreviewRequest
  ) => Promise<StudioAgentWorkspacePreview | null>
  list: () => Promise<ManagedAgentInstance[]>
  import: (instances: ManagedAgentInstance[]) => Promise<ManagedAgentInstance[]>
  upsert: (instance: ManagedAgentInstance) => Promise<ManagedAgentInstance>
  update: (args: {
    id: string
    updates: Omit<ManagedAgentInstanceUpdate, 'workspaceId' | 'workspacePath'>
  }) => Promise<ManagedAgentInstance | null>
}
