import type { StudioRuntimeEventStore } from '../studio-ops/studio-runtime-event-store'

type Events = Pick<StudioRuntimeEventStore, 'latest' | 'append'>

const objectId = (agentId: string) => `agent-model:${agentId}`

/**
 * The model the operator picked for one Agent in its settings (the department dialog or the chat
 * sidebar). Why: for systems that keep the model in the native session (Antigravity, Grok,
 * Hermes…) that choice only reached the sessions that already existed; every new session started
 * on the tier model again. The choice is kept per Agent, so new sessions start on it too, until the
 * operator gives the Agent a tier again.
 */
export class StudioAgentModelChoices {
  constructor(private readonly events: Events) {}

  choose(agent: { id: string; system: string }, model: string): void {
    this.events.append(
      {
        kind: 'inspection',
        level: 'info',
        objectId: objectId(agent.id),
        agentId: agent.id,
        state: 'agent_model_chosen',
        modelSelection: { system: agent.system, model, source: 'manual' }
      },
      false
    )
  }

  /** A tier written for the Agent replaces its own pick. */
  clear(agentId: string): void {
    if (!this.chosen(agentId)) {
      return
    }
    this.events.append(
      {
        kind: 'inspection',
        level: 'info',
        objectId: objectId(agentId),
        agentId,
        state: 'agent_model_cleared'
      },
      false
    )
  }

  /** The Agent's own pick, when it was made for the system the Agent runs on now. */
  chosen(agentId: string, system?: string): string | null {
    const event = this.events.latest('inspection', objectId(agentId))
    const selection = event?.state === 'agent_model_chosen' ? event.modelSelection : undefined
    return selection && (!system || selection.system === system) ? selection.model : null
  }
}

let registered: StudioAgentModelChoices | null = null

/** The staffing composition owns the choices; session creation outside it reads them here. */
export function registerStudioAgentModelChoices(choices: StudioAgentModelChoices | null): void {
  registered = choices
}

export function studioAgentChosenModel(agentId: string, system: string): string | null {
  return registered?.chosen(agentId, system) ?? null
}

/** Claude and Codex keep their settings with the Agent; their model pick lands here as well. */
export function chooseStudioAgentModel(agent: { id: string; system: string }, model: string): void {
  registered?.choose(agent, model)
}
