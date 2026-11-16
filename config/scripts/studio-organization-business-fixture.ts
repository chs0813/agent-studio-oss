import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getDefaultPersistedState, FLOATING_TERMINAL_WORKTREE_ID } from '../../src/shared/constants'
import type { ManagedAgentInstance } from '../../src/shared/managed-agent-types'
import { organizationProjectFixtures } from './managed-agent-organization-ui-acceptance.mjs'

export function createBusinessFixture(
  directory: string,
  additionalAgentIds: readonly string[] = [],
  executorAgentId = 'installed-codex-ui-seed'
) {
  const profile = join(directory, 'profile')
  const workspace = join(directory, 'work')
  mkdirSync(join(profile, 'profiles/local-default'), { recursive: true })
  mkdirSync(workspace, { recursive: true })
  const rosterPath = process.env.STUDIO_ORGANIZATION_TEST_ROSTER
  if (!rosterPath) {
    throw new Error('Existing stable test roster is required')
  }
  const roster: ManagedAgentInstance[] = JSON.parse(
    readFileSync(rosterPath, 'utf8')
  ).managedAgentInstances
  const ids = [
    'installed-project-owner-ui-seed',
    executorAgentId,
    'installed-grok-ui-seed',
    ...additionalAgentIds
  ]
  const agents = ids.map((id) => {
    const original = roster.find((agent) => agent.id === id)
    if (!original) {
      throw new Error(`Stable test identity missing: ${id}`)
    }
    return { ...original, workspaceId: FLOATING_TERMINAL_WORKTREE_ID, workspacePath: workspace }
  })
  const state = getDefaultPersistedState(profile)
  Object.assign(state, organizationProjectFixtures(profile, false), {
    // Isolate conversations while preserving the stable Agent and its native configuration.
    managedAgentInstances: agents.map((agent) => ({ ...agent, providerSession: undefined }))
  })
  writeFileSync(join(profile, 'profiles/local-default/orca-data.json'), JSON.stringify(state))
  writeFileSync(
    join(profile, 'orca-profile-index.json'),
    JSON.stringify({
      schemaVersion: 1,
      activeProfileId: 'local-default',
      profiles: [
        {
          id: 'local-default',
          name: 'Acceptance',
          kind: 'local',
          avatar: { kind: 'initials', initials: 'A', color: 'neutral' },
          createdAt: Date.now(),
          updatedAt: Date.now(),
          lastOpenedAt: Date.now()
        }
      ]
    })
  )
  return { profile, workspace, rosterPath, ids, agents }
}
