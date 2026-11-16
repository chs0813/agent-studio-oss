import { z } from 'zod'
import { STUDIO_TOOL_NAMES as tools } from './studio-role-permissions'
const id = z.string().trim().min(1).max(240)
const entry = z
  .object({
    id,
    permissionId: z.enum(
      [
        tools.createDepartment,
        tools.createPost,
        tools.updatePost,
        tools.appoint,
        tools.setPostTier
      ],
      { error: 'studio_approval_plan_permission_not_eligible' }
    ),
    arguments: z.record(z.string(), z.unknown()).superRefine((value, context) => {
      if (!z.json().safeParse(value).success) {
        context.addIssue({
          code: 'custom',
          message: 'studio_approval_plan_json_arguments_required'
        })
      }
    })
  })
  .strict()
export const StudioApprovalPlanInputSchema = z
  .object({
    reference: z.object({ kind: z.enum(['ticket', 'document']), id }).strict(),
    projectId: id.nullable(),
    entries: z.array(entry).min(1)
  })
  .strict()
export const StudioApprovalPlanSchema = StudioApprovalPlanInputSchema.extend({
  entries: z.array(entry.extend({ argumentsHash: z.string().regex(/^[a-f0-9]{64}$/) })).min(1)
})
export type StudioApprovalPlan = z.infer<typeof StudioApprovalPlanSchema>
export const StudioApprovalPlanUseSchema = z
  .object({ roomId: id, requestId: id, entryId: id })
  .strict()
export type StudioApprovalPlanUse = z.infer<typeof StudioApprovalPlanUseSchema>

export const StudioApprovalPlanEventFields = {
  approvalPlan: StudioApprovalPlanSchema.optional(),
  approvalPlanUse: StudioApprovalPlanUseSchema.optional(),
  permissionPlanUse: StudioApprovalPlanUseSchema.optional(),
  approvalPlanReadback: z.record(z.string(), z.unknown()).optional()
}
