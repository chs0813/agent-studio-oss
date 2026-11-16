import type { StudioAgentWorkspaceRequest } from './studio-agent-workspace'
import { StudioApprovalPolicySchema } from './studio-approval-policy'
import { StudioMcpRefsSchema } from './studio-mcp'
import { z } from 'zod'
import { CustomRoleTemplateSchema } from './role-library'
import { ModelTierSchema, ModelTierTableSchema, type ModelTier } from './studio-model-tiers'
import {
  OrganizationUnitSchema,
  StructurePositionSchema,
  RoleAppointmentSchema,
  organizationRoleFields
} from './managed-agent-structure-types'
import type { ManagedAgentAccessSnapshot } from './managed-agent-access-types'
import type { ManagedAgentInstance, ManagedAgentSystem } from './managed-agent-types'
import { ManagedAgentOrganizationViewSchema } from './managed-agent-organization-types'
import {
  ManagedAgentRoleTemplateSelectionSchema,
  ManagedAgentRoleTemplateApplicationSchema,
  type ManagedAgentRoleTemplateSelection
} from './managed-agent-role-template-types'

const directoryId = z.string().min(1).max(160)
const revision = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const responsibilities = z.string().trim().max(8000)

export const ManagedAgentRoleSchema = z
  .object({
    id: directoryId,
    name: z.string().trim().min(1).max(80),
    responsibilities,
    ...organizationRoleFields
  })
  .strict()
  .refine(
    (role) => (role.permissions === undefined) === (role.permissionSchemaVersion === undefined),
    { message: 'studio_role_permission_version_required' }
  )

export const ManagedAgentAssignmentSchema = z
  .object({
    projectId: directoryId.nullable(),
    roleIds: z.array(directoryId).max(32),
    responsibilities
  })
  .strict()

export const ManagedAgentProfileSchema = z
  .object({
    agentId: directoryId,
    revision,
    assignments: z.array(ManagedAgentAssignmentSchema).max(50),
    roleTemplate: ManagedAgentRoleTemplateSelectionSchema.nullable().optional(),
    templateCustomization: z.string().max(8000).optional(),
    templateApplications: z.array(ManagedAgentRoleTemplateApplicationSchema).max(30).optional(),
    /** The tier this Agent's sessions start on; see studio-model-tiers. */
    modelTier: ModelTierSchema.optional(),
    claudeAiConnectorsEnabled: z.boolean().optional(),
    mcpServerRefs: StudioMcpRefsSchema.optional()
  })
  .strict()

export const StudioDirectoryGovernanceSchema = z
  .object({
    schemaVersion: z.literal(1),
    revision,
    roles: z.array(ManagedAgentRoleSchema).max(200),
    organizationUnits: z.array(OrganizationUnitSchema).max(200).optional(),
    structurePositions: z.array(StructurePositionSchema).max(400).optional(),
    profiles: z.array(ManagedAgentProfileSchema).max(500),
    organizationViews: z.array(ManagedAgentOrganizationViewSchema).max(500).optional(),
    roleTemplates: z.array(CustomRoleTemplateSchema).max(200).optional(),
    modelTiers: ModelTierTableSchema.optional(),
    approvalPolicy: StudioApprovalPolicySchema.optional()
  })
  .strict()

export const ManagedAgentProfileWriteSchema = z
  .object({
    agentId: directoryId,
    expectedRevision: revision,
    assignments: z.array(ManagedAgentAssignmentSchema).max(50),
    roleTemplate: ManagedAgentRoleTemplateSelectionSchema.nullable().optional(),
    templateCustomization: z.string().max(8000).optional(),
    modelTier: ModelTierSchema.nullable().optional(),
    claudeAiConnectorsEnabled: z.boolean().nullable().optional(),
    mcpServerRefs: StudioMcpRefsSchema.optional()
  })
  .strict()

export const ManagedAgentRoleWriteSchema = z
  .object({
    id: directoryId.optional(),
    name: z.string().trim().min(1).max(80),
    responsibilities,
    expectedRevision: revision
  })
  .strict()

export type ManagedAgentRole = z.infer<typeof ManagedAgentRoleSchema>
export type ManagedAgentAssignment = z.infer<typeof ManagedAgentAssignmentSchema>
export type ManagedAgentProfile = z.infer<typeof ManagedAgentProfileSchema>
export type StudioDirectoryGovernance = z.infer<typeof StudioDirectoryGovernanceSchema>
export type ManagedAgentProfileWrite = z.infer<typeof ManagedAgentProfileWriteSchema>
export type ManagedAgentRoleWrite = z.infer<typeof ManagedAgentRoleWriteSchema>
export const ManagedAgentStructureWriteSchema = z
  .object({
    expectedRevision: revision,
    organizationUnits: z.array(OrganizationUnitSchema).max(200),
    roles: z.array(ManagedAgentRoleSchema).max(200),
    structurePositions: z.array(StructurePositionSchema).max(400),
    appointments: z.array(RoleAppointmentSchema).max(200)
  })
  .strict()
export type ManagedAgentStructureWrite = z.infer<typeof ManagedAgentStructureWriteSchema>
export type ManagedAgentDirectorySnapshot = StudioDirectoryGovernance & {
  access?: ManagedAgentAccessSnapshot
  projects: { id: string; displayName: string }[]
  roleTemplateApplicationMode?: 'codex-native-per-turn-context'
  codexReadOnlyAtCreation?: true
  studioWorkspaceSystems?: readonly ManagedAgentSystem[]
  roleTemplateSystems?: ManagedAgentSystem[]
}
export type ManagedAgentCreateWithProfile = {
  workspacePreparation?: StudioAgentWorkspaceRequest
  instance: ManagedAgentInstance
  assignments: ManagedAgentAssignment[]
  expectedRevision: number
  roleTemplate?: ManagedAgentRoleTemplateSelection | null
  templateCustomization?: string
  modelTier?: ModelTier
}
export type ManagedAgentCreationProfile = Omit<ManagedAgentCreateWithProfile, 'instance'>

export function emptyDirectoryGovernance(): StudioDirectoryGovernance {
  return {
    schemaVersion: 1,
    revision: 0,
    profiles: [],
    roles: [
      {
        id: 'studio-role-controller',
        name: '主控',
        responsibilities: '协调目标、任务分工与验收。'
      },
      {
        id: 'studio-role-executor',
        name: '执行',
        responsibilities: '在授权范围内实现、验证并交付任务。'
      },
      {
        id: 'studio-role-reviewer',
        name: '审核',
        responsibilities: '复核交付证据、风险与验收条件。'
      }
    ]
  }
}

export function emptyAgentAssignments(): ManagedAgentAssignment[] {
  return [{ projectId: null, roleIds: [], responsibilities: '' }]
}
