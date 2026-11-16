import { z } from 'zod'
import { isManagedAgentSystem, type ManagedAgentSystem } from './managed-agent-types'
import { StudioPermissionIdSchema } from './studio-role-permissions'
import { NativeSessionRequestOriginSchema } from './native-session-request-origin'

const id = z.string().min(1).max(240)
/** Written only by the original host tool owner, never accepted as model approval arguments. */
export const StudioPermissionActionSchema = z
  .object({
    schemaVersion: z.literal(1),
    validity: z.literal('native_turn'),
    actionId: id,
    agentId: id,
    system: z.custom<ManagedAgentSystem>(isManagedAgentSystem),
    sessionId: id,
    turnId: id,
    callId: id,
    requestOrigin: NativeSessionRequestOriginSchema.optional(),
    permissionId: StudioPermissionIdSchema,
    approvalLegacyMode: z.enum(['auto', 'operator']).optional(),
    approvalOperatorOnly: z.literal(true).optional(),
    requiredPermissionIds: z.array(StudioPermissionIdSchema).min(1).max(8),
    projectId: id.nullable(),
    argumentsHash: z.string().regex(/^[a-f0-9]{64}$/),
    policyKey: z.string().regex(/^[a-f0-9]{24}$/),
    policyRevision: z.number().int().nonnegative()
  })
  .strict()
export type StudioPermissionAction = z.infer<typeof StudioPermissionActionSchema>

export const StudioPermissionExecutionSchema = z
  .object({
    schemaVersion: z.literal(1),
    actionId: id,
    phase: z.enum(['not_started', 'claimed', 'returned', 'unverifiable']),
    argumentsHash: z.string().regex(/^[a-f0-9]{64}$/)
  })
  .strict()
