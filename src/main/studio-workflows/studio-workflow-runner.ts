import { z } from 'zod'

/** An automation bound to an n8n workflow, as a department manager sees it. */
export type StudioWorkflowEntry = {
  automationId: string
  name: string
  enabled: boolean
  schedule: string
  lastRun: { status: string; at: number } | null
}

export type StudioWorkflowRunner = {
  list(): StudioWorkflowEntry[]
  projectFor?(automationId: string): string | null
  run(automationId: string): Promise<{ runId: string; status: string }>
}

export const WorkflowRunRequestSchema = z
  .object({
    automationId: z.string().trim().min(1).max(200),
    /** Why the manager runs it now; kept in the Room with the tool call. */
    reason: z.string().trim().min(1).max(2000)
  })
  .strict()

let current: StudioWorkflowRunner | null = null

/**
 * Late-bound bridge from Room tools to 自动化. Automations and Rooms are composed by different
 * startup paths, and a host may run Rooms without automations, so the automation host registers
 * the runner when it exists and Room tools refuse cleanly when it does not.
 */
export function setStudioWorkflowRunner(runner: StudioWorkflowRunner | null): void {
  current = runner
}

export function studioWorkflowRunner(): StudioWorkflowRunner | null {
  return current
}
