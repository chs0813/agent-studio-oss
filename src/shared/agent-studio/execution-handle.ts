import { z } from 'zod'

const boundedId = z.string().trim().min(1).max(200)

export const AGENT_STUDIO_TASK_AUTHORITY = 'agent-studio' as const

export const AGENT_STUDIO_EXECUTION_OWNERS = {
  task: 'agent-studio',
  workflow: 'agent-studio',
  room: 'agent-studio',
  runtime: 'orca',
  worktree: 'orca',
  terminal: 'orca',
  browser: 'orca',
  computer: 'orca',
  emulator: 'orca',
  modelRouting: 'agent-gateway',
  knowledgeEvolution: 'agent-evolve'
} as const

export const AgentStudioExecutionHandleSchema = z
  .object({
    schemaVersion: z.literal(1),
    authority: z.literal(AGENT_STUDIO_TASK_AUTHORITY),
    studioTaskId: boundedId,
    correlationId: boundedId,
    attemptId: boundedId,
    runtimeId: boundedId,
    workspaceId: boundedId,
    worktreeId: boundedId,
    terminalHandle: boundedId,
    dispatchId: boundedId.optional(),
    outputCursor: z.number().int().nonnegative().optional(),
    state: z.enum(['allocated', 'attached', 'running', 'terminal', 'blocked']),
    updatedAt: z.iso.datetime({ offset: true })
  })
  .strict()

export type AgentStudioExecutionHandle = z.infer<typeof AgentStudioExecutionHandleSchema>

export function parseAgentStudioExecutionHandle(input: unknown): AgentStudioExecutionHandle {
  return AgentStudioExecutionHandleSchema.parse(input)
}

export function isAgentStudioExecutionHandle(input: unknown): input is AgentStudioExecutionHandle {
  return AgentStudioExecutionHandleSchema.safeParse(input).success
}
