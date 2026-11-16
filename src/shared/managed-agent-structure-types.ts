import { z } from 'zod'
import { ModelTierSchema } from './studio-model-tiers'
import { StudioRoutineSchema } from './studio-routine'
import { StudioRolePermissionsSchema } from './studio-role-permissions'
import { StudioWorkshopBindingSchema } from './studio-workshop-template'

const id = z.string().min(1).max(160)
export const OrganizationUnitSchema = z
  .object({
    id,
    name: z.string().trim().min(1).max(80),
    kind: z.enum(['group', 'department', 'team']),
    parentId: id.nullable(),
    /** The post that receives this department's tickets and hands them to its members. */
    leadRoleId: id.nullable().optional(),
    /** The business project a business department owns; shared departments leave it unset. */
    projectId: id.nullable().optional(),
    /** The department's own Room, where its lead dispatches and its members report. */
    roomId: id.nullable().optional(),
    /** A department with an organization-wide job; at most one unit holds each. */
    function: z
      .enum(['think_tank', 'business_development', 'efficiency', 'operations'])
      .nullable()
      .optional(),
    /** Work the department does on a schedule; each run is a routine ticket to its lead. */
    routines: z.array(StudioRoutineSchema).max(20).optional(),
    workshopTemplate: StudioWorkshopBindingSchema.optional()
  })
  .strict()

export const organizationRoleFields = {
  permissions: StudioRolePermissionsSchema.optional(),
  permissionSchemaVersion: z.literal(1).optional(),
  organizationUnitId: id.nullable().optional(),
  managerRoleId: id.nullable().optional(),
  primaryAgentId: id.nullable().optional(),
  /** The library role a new Agent in this post starts with, e.g. from a department preset. */
  suggestedRoleTemplateId: id.nullable().optional(),
  /** The model tier a new Agent in this post starts on; unset means lead strong, staff standard. */
  suggestedModelTier: ModelTierSchema.nullable().optional()
}

export const StructurePositionSchema = z
  .object({
    kind: z.enum(['unit', 'role']),
    id,
    x: z.number().finite().min(-100000).max(100000),
    y: z.number().finite().min(-100000).max(100000)
  })
  .strict()

export const RoleAppointmentSchema = z
  .object({
    roleId: id,
    projectId: id.nullable(),
    agentIds: z.array(id).max(500)
  })
  .strict()

export type OrganizationUnit = z.infer<typeof OrganizationUnitSchema>
export type StructurePosition = z.infer<typeof StructurePositionSchema>
