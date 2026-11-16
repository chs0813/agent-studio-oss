import { z } from 'zod'

const hash = z.string().regex(/^[a-f0-9]{64}$/)
export const ManagedAgentRoleTemplateSelectionSchema = z
  .object({
    templateId: z.string().min(1).max(160),
    version: z.string().min(1).max(80),
    contentHash: hash
  })
  .strict()
export const ManagedAgentRoleTemplateApplicationSchema = z
  .object({
    templateId: z.string().min(1).max(160),
    version: z.string().min(1).max(80),
    contentHash: hash,
    contextHash: hash,
    sessionId: z.string().min(1).max(200),
    turnId: z.string().min(1).max(200),
    acceptedAt: z.number().int().nonnegative(),
    mode: z.literal('per-turn-context'),
    evidence: z.enum(['provider-accepted', 'native-completed']).optional()
  })
  .strict()
export type ManagedAgentRoleTemplateSelection = z.infer<
  typeof ManagedAgentRoleTemplateSelectionSchema
>
export type ManagedAgentRoleTemplateApplication = z.infer<
  typeof ManagedAgentRoleTemplateApplicationSchema
>
export type ManagedAgentRoleContext = {
  agentId: string
  template?: ManagedAgentRoleTemplateSelection
  contextHash: string
  text: string
}
