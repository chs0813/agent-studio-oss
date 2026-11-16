import { expect, it } from 'vitest'
import {
  emptyDirectoryGovernance,
  type ManagedAgentDirectorySnapshot
} from './managed-agent-directory-types'
import { studioAgentModelDefault } from './studio-agent-model-default'

const agent = { id: 'model-default-fixture', system: 'claude' as const }
function fixture(): ManagedAgentDirectorySnapshot {
  return {
    ...emptyDirectoryGovernance(),
    projects: [],
    roles: [
      { id: 'engineer', name: 'Engineer', responsibilities: '', suggestedModelTier: 'strong' },
      { id: 'reviewer', name: 'Reviewer', responsibilities: '', suggestedModelTier: 'light' }
    ],
    profiles: [
      {
        agentId: agent.id,
        revision: 1,
        assignments: [{ projectId: null, roleIds: ['engineer'], responsibilities: '' }]
      }
    ],
    modelTiers: {
      claude: { strong: 'opus', standard: 'sonnet', light: 'haiku' },
      codex: { strong: 'native-codex-model' }
    }
  }
}

it('resolves a post default from the original tier table', () => {
  expect(studioAgentModelDefault(fixture(), agent)).toEqual({
    source: 'post',
    tier: 'strong',
    model: 'opus',
    roleIds: ['engineer']
  })
})

it('keeps an existing personal override ahead of the post default', () => {
  const directory = fixture()
  directory.profiles = directory.profiles.map((profile) => ({ ...profile, modelTier: 'light' }))
  expect(studioAgentModelDefault(directory, agent)).toEqual({
    source: 'personal',
    tier: 'light',
    model: 'haiku',
    roleIds: []
  })
})

it('does not leak a project appointment into the Agent default', () => {
  const directory = fixture()
  directory.profiles = directory.profiles.map((profile) => ({
    ...profile,
    assignments: [{ projectId: 'project', roleIds: ['engineer'], responsibilities: '' }]
  }))
  expect(studioAgentModelDefault(directory, agent)).toEqual({
    source: 'system',
    tier: null,
    model: null,
    roleIds: []
  })
})

it('reports conflicting post tiers instead of picking an array-order winner', () => {
  const directory = fixture()
  directory.profiles = directory.profiles.map((profile) => ({
    ...profile,
    assignments: [{ projectId: null, roleIds: ['engineer', 'reviewer'], responsibilities: '' }]
  }))
  expect(studioAgentModelDefault(directory, agent)).toEqual({
    source: 'conflict',
    tier: null,
    model: null,
    roleIds: ['engineer', 'reviewer']
  })
})

it('accepts several posts that agree on one tier', () => {
  const directory = fixture()
  directory.roles = directory.roles.map((role) => ({ ...role, suggestedModelTier: 'strong' }))
  directory.profiles = directory.profiles.map((profile) => ({
    ...profile,
    assignments: [{ projectId: null, roleIds: ['engineer', 'reviewer'], responsibilities: '' }]
  }))
  expect(studioAgentModelDefault(directory, agent)).toEqual({
    source: 'post',
    tier: 'strong',
    model: 'opus',
    roleIds: ['engineer', 'reviewer']
  })
})

it('leaves an absent model mapping unknown rather than inventing a native model', () => {
  const directory = fixture()
  directory.modelTiers = {}
  expect(studioAgentModelDefault(directory, agent)).toMatchObject({
    source: 'post',
    tier: 'strong',
    model: null
  })
})

it('uses only the configured models of the actual system', () => {
  expect(studioAgentModelDefault(fixture(), { ...agent, system: 'codex' })).toMatchObject({
    source: 'post',
    model: 'native-codex-model'
  })
  expect(studioAgentModelDefault(fixture(), { ...agent, system: 'grok' }).model).toBeNull()
})

it('retains the original system default when no profile exists', () => {
  const directory = fixture()
  directory.profiles = []
  expect(studioAgentModelDefault(directory, agent)).toEqual({
    source: 'system',
    tier: null,
    model: null,
    roleIds: []
  })
})
