import { readFileSync } from 'node:fs'
import { z } from 'zod'

const rosterSchema = z.object({
  managedAgentInstances: z.array(z.object({ id: z.string(), system: z.string() }))
})
const frameSchema = z.object({ type: z.string(), payload: z.unknown() })
const sessionSchema = z.object({ id: z.string() })
const contextSchema = z.object({ turn_id: z.string(), model: z.string().min(1) })
const completionSchema = z.object({
  type: z.literal('task_complete'),
  turn_id: z.string(),
  last_agent_message: z.string()
})

/** Resolve a stable test identity before starting a provider process. Never edit the roster. */
export function readModelCanaryAgent(profile: string, agentId: string): string {
  const roster = rosterSchema.parse(JSON.parse(readFileSync(profile, 'utf8')))
  const matches = roster.managedAgentInstances.filter((agent) => agent.id === agentId)
  if (matches.length !== 1 || matches[0]?.system !== 'codex') {
    throw new Error('a14_existing_codex_agent_required')
  }
  return agentId
}

/** Read one provider-named rollout, not a history scan or a requested-model echo. */
export function codexCanaryTurnEvidence(transcript: string, sessionId: string, turnId: string) {
  const sessions = new Set<string>()
  const models = new Set<string>()
  const replies = new Set<string>()
  for (const line of transcript.split('\n').filter(Boolean)) {
    const frame = frameSchema.parse(JSON.parse(line))
    if (frame.type === 'session_meta') {
      sessions.add(sessionSchema.parse(frame.payload).id)
    }
    if (frame.type === 'turn_context') {
      const context = contextSchema.parse(frame.payload)
      if (context.turn_id === turnId) {
        models.add(context.model)
      }
    }
    if (frame.type === 'event_msg') {
      const completion = completionSchema.safeParse(frame.payload)
      if (completion.success && completion.data.turn_id === turnId) {
        replies.add(completion.data.last_agent_message)
      }
    }
  }
  if (sessions.size !== 1 || !sessions.has(sessionId)) {
    throw new Error('a14_rollout_session_mismatch')
  }
  if (models.size !== 1 || replies.size !== 1) {
    throw new Error('a14_rollout_turn_model_unverifiable')
  }
  return z.object({ model: z.string(), reply: z.string() }).parse({
    model: [...models][0],
    reply: [...replies][0]
  })
}
