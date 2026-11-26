import { expect, it } from 'vitest'
import {
  emptyDirectoryGovernance,
  type ManagedAgentDirectorySnapshot
} from '../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type {
  StudioRuntimeEvent,
  StudioRuntimeEventInput
} from '../../shared/studio-runtime-events'
import { StudioAgentModelChoices } from './studio-agent-model-choice'
import { StudioModelTierSessions } from './studio-model-tier-sessions'

function events() {
  const latest = new Map<string, StudioRuntimeEvent>()
  return {
    latest: (_kind: StudioRuntimeEvent['kind'], key: string) => latest.get(key) ?? null,
    append: (input: StudioRuntimeEventInput) => {
      const event: StudioRuntimeEvent = {
        id: 'event',
        at: new Date().toISOString(),
        agentId: null,
        roomId: null,
        sessionId: null,
        ticketId: null,
        reason: null,
        ...input
      }
      latest.set(input.objectId, event)
      return event
    }
  }
}

const agent: ManagedAgentInstance = {
  id: 'agy-1',
  system: 'antigravity',
  displayName: 'AGY',
  workspaceId: 'folder',
  workspacePath: '/work',
  createdAt: '2026-11-18T00:00:00.000Z',
  lastOpenedAt: null,
  tabId: null
}
const directory: ManagedAgentDirectorySnapshot = {
  ...emptyDirectoryGovernance(),
  projects: [],
  profiles: [{ agentId: agent.id, revision: 1, assignments: [], modelTier: 'standard' }],
  modelTiers: { antigravity: { standard: 'gemini-flash', strong: 'gemini-pro' } }
}

// Why: 11-18 the operator set an Antigravity Agent's model in its settings; new sessions of
// that Agent still started on the tier model.
it("puts the Agent's own pick ahead of its tier until a tier is written again", () => {
  const choices = new StudioAgentModelChoices(events())
  const sessions = new StudioModelTierSessions({
    agents: () => [agent],
    directory: () => directory,
    adapter: () => undefined,
    roomBindings: () => [],
    agentModel: (agentId, system) => choices.chosen(agentId, system)
  })
  expect(sessions.modelFor(agent.id)).toBe('gemini-flash')
  choices.choose(agent, 'claude-sonnet-thinking')
  expect(sessions.modelFor(agent.id)).toBe('claude-sonnet-thinking')
  expect(choices.chosen(agent.id, 'grok')).toBeNull()
  choices.clear(agent.id)
  expect(sessions.modelFor(agent.id)).toBe('gemini-flash')
})
