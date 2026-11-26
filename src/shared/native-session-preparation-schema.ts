import { z } from 'zod'

const id = z.string().min(1).max(240)
/** Frozen native identity shared by preparation journals; it is not live process evidence. */
export const FrozenNativeSessionBindingSchema = z
  .object({
    agent: id,
    sessionId: id,
    sourceSessionId: id.optional(),
    managedAgentId: id,
    workspaceId: z.string().min(1).max(32768).optional(),
    agentInstanceId: id.nullable().optional(),
    model: id.nullable().optional(),
    effort: id.nullable().optional(),
    cwd: z.string().min(1).max(32768),
    transcriptPath: z.string().min(1).nullable().optional()
  })
  .strict()

export const NativeSessionPreparationSchema = z
  .object({
    creationId: id,
    state: z.enum(['pending', 'creating', 'bound', 'ready']),
    sourceBinding: FrozenNativeSessionBindingSchema,
    executionWorkspace: z
      .object({ workspaceId: id, cwd: z.string().min(1).max(32768), executionHostId: id })
      .strict()
      .optional(),
    setupPending: z.boolean().optional(),
    controls: z
      .array(z.object({ id, value: z.union([z.string(), z.boolean()]) }).strict())
      .max(100)
      .optional()
  })
  .strict()
