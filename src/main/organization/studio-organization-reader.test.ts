import { afterEach, describe, expect, it } from 'vitest'
import {
  emptyDirectoryGovernance,
  type ManagedAgentProfile
} from '../../shared/managed-agent-directory-types'
import { ManagedAgentModelSettings } from '../native-session/claude-agent-session-settings'
import { attachSavedAgentModelSource } from '../native-session/saved-agent-model-source'
import { createStudioOrganizationReader } from './studio-organization-reader'
import {
  resolveStudioOrganizationRole,
  scopeStudioOrganization
} from '../../shared/studio-organization-read'

function fixture() {
  const directory = {
    ...emptyDirectoryGovernance(),
    projects: [],
    revision: 7,
    roles: [{ id: 'dev', name: '开发', responsibilities: '交付', primaryAgentId: 'a' }],
    profiles: ['a', 'b'].map((agentId) => ({
      agentId,
      revision: 1,
      templateCustomization: 'private instructions',
      assignments: [{ projectId: null, roleIds: ['dev'], responsibilities: 'private notes' }]
    }))
  }
  const agents = ['a', 'b'].map(
    (id) =>
      ({
        id,
        displayName: id,
        system: 'codex',
        workspaceId: `workspace-${id}`,
        workspacePath: '/private/path',
        createdAt: '',
        lastOpenedAt: null,
        tabId: null,
        providerSession: { key: 'session_id', id: 'private-native-id' }
      }) as const
  )
  return {
    directory,
    agents,
    reader: createStudioOrganizationReader({
      getManagedAgentDirectory: () => directory,
      getManagedAgentInstances: () => agents
    })
  }
}

describe('read-through organization service', () => {
  it('shares current directory revision without exporting native sessions or template context', () => {
    const f = fixture()
    const snapshot = f.reader()
    expect(snapshot.directoryRevision).toBe(7)
    expect(snapshot.agents[0]).toEqual({
      agentId: 'a',
      displayName: 'a',
      system: 'codex',
      modelTier: null,
      model: null,
      workspaceId: 'workspace-a',
      assignments: [{ projectId: null, roleIds: ['dev'] }]
    })
    expect(JSON.stringify(snapshot)).not.toContain('private')
    f.directory.revision = 8
    expect(f.reader().directoryRevision).toBe(8)
  })
  it('records on each post the execution system and model of whoever holds it', () => {
    const f = fixture()
    const directory = {
      ...f.directory,
      modelTiers: { codex: { strong: 'gpt-5.5' } },
      profiles: f.directory.profiles.map((profile): ManagedAgentProfile =>
        profile.agentId === 'a' ? { ...profile, modelTier: 'strong' as const } : profile
      )
    }
    const reader = createStudioOrganizationReader({
      getManagedAgentDirectory: () => directory,
      getManagedAgentInstances: () => f.agents
    })
    expect(reader().roles[0]?.holders).toEqual([
      { agentId: 'a', displayName: 'a', system: 'codex', modelTier: 'strong', model: 'gpt-5.5' },
      { agentId: 'b', displayName: 'b', system: 'codex', modelTier: null, model: null }
    ])
  })
  it('resolves an explicit primary only inside the active Room and project scope', () => {
    const snapshot = fixture().reader()
    expect(resolveStudioOrganizationRole(snapshot, { roleId: 'dev' })).toMatchObject({
      ok: true,
      agentId: 'a',
      directoryRevision: 7
    })
    const scoped = scopeStudioOrganization(snapshot, ['b'])
    expect(scoped.agents.map((agent) => agent.agentId)).toEqual(['b'])
    expect(resolveStudioOrganizationRole(scoped, { roleId: 'dev' })).toEqual({
      ok: false,
      reason: 'role_primary_unavailable',
      roleId: 'dev',
      directoryRevision: 7
    })
  })
  it('keeps disabled appointments readable but excludes them from new role routing', () => {
    const f = fixture()
    const agents = f.agents.map((agent) => ({ ...agent, disabled: agent.id === 'a' }))
    const reader = createStudioOrganizationReader({
      getManagedAgentDirectory: () => f.directory,
      getManagedAgentInstances: () => agents
    })
    expect(reader().agents[0]).toMatchObject({ agentId: 'a', disabled: true })
    expect(resolveStudioOrganizationRole(reader(), { roleId: 'dev' })).toMatchObject({
      ok: false,
      reason: 'role_primary_unavailable'
    })
    const primary = agents.find((agent) => agent.id === 'a')
    if (!primary) {
      throw new Error('missing fixture Agent')
    }
    primary.disabled = false
    expect(resolveStudioOrganizationRole(reader(), { roleId: 'dev' })).toMatchObject({
      ok: true,
      agentId: 'a'
    })
  })
  it('reports ambiguous, vacant, and unknown roles rather than guessing a fallback Agent', () => {
    const snapshot = fixture().reader()
    snapshot.roles[0].primaryAgentId = null
    expect(resolveStudioOrganizationRole(snapshot, { roleId: 'dev' })).toMatchObject({
      ok: false,
      reason: 'role_ambiguous'
    })
    expect(
      resolveStudioOrganizationRole(scopeStudioOrganization(snapshot, ['a']), { roleId: 'dev' })
    ).toMatchObject({ ok: true, agentId: 'a' })
    expect(
      resolveStudioOrganizationRole(scopeStudioOrganization(snapshot, []), { roleId: 'dev' })
    ).toMatchObject({ ok: false, reason: 'role_vacant' })
    expect(resolveStudioOrganizationRole(snapshot, { roleId: 'missing' })).toMatchObject({
      ok: false,
      reason: 'role_not_found'
    })
    snapshot.agents[0].assignments = [{ projectId: 'project-a', roleIds: ['dev'] }]
    expect(
      resolveStudioOrganizationRole(scopeStudioOrganization(snapshot, ['a']), { roleId: 'dev' })
    ).toMatchObject({ ok: false, reason: 'role_vacant' })
    expect(
      resolveStudioOrganizationRole(scopeStudioOrganization(snapshot, ['a']), {
        roleId: 'dev',
        projectId: 'project-a'
      })
    ).toMatchObject({ ok: true, agentId: 'a' })
  })
})

afterEach(() => attachSavedAgentModelSource(null))

function modelsOf(
  rows: readonly {
    id: string
    system: 'claude' | 'codex' | 'hermes' | 'grok'
    tier?: 'strong' | 'standard' | 'light'
    saved?: string
  }[]
): { agents: Record<string, string | null>; holders: Record<string, string | null> } {
  const settings = new ManagedAgentModelSettings()
  for (const row of rows) {
    if (!row.saved) {
      continue
    }
    settings.setModel(
      { agent: row.system, sessionId: 'display', managedAgentId: row.id },
      { model: row.saved }
    )
  }
  attachSavedAgentModelSource(settings)
  const directory = {
    ...emptyDirectoryGovernance(),
    projects: [],
    revision: 1,
    modelTiers: {
      claude: { strong: 'sonnet', light: 'haiku' },
      codex: { strong: 'gpt-6.1-terra', standard: 'gpt-6.1-sol' },
      hermes: {
        strong: 'antigravity:gemini-3.8-flash-high',
        standard: 'antigravity:gemini-3.8-flash-medium',
        light: 'antigravity:gemini-3.8-flash-low'
      },
      grok: { strong: 'grok-4.7', standard: 'grok-4.7', light: 'grok-4.6' }
    },
    roles: [{ id: 'dev', name: '开发', responsibilities: '', primaryAgentId: rows[0]?.id ?? null }],
    profiles: rows.map((row) => ({
      agentId: row.id,
      revision: 1,
      ...(row.tier ? { modelTier: row.tier } : {}),
      assignments: [{ projectId: null, roleIds: ['dev'], responsibilities: '' }]
    }))
  }
  const reader = createStudioOrganizationReader({
    getManagedAgentDirectory: () => directory,
    getManagedAgentInstances: () =>
      rows.map((row) => ({
        id: row.id,
        displayName: row.id,
        system: row.system,
        workspaceId: 'workspace',
        workspacePath: '/workspace',
        createdAt: '',
        lastOpenedAt: null,
        tabId: null,
        providerSession: { key: 'session_id', id: 'native' }
      }))
  })
  const snapshot = reader()
  const agents: Record<string, string | null> = {}
  for (const agent of snapshot.agents) {
    agents[agent.agentId] = agent.model ?? null
  }
  const holders: Record<string, string | null> = {}
  for (const holder of snapshot.roles[0]?.holders ?? []) {
    holders[holder.agentId] = holder.model ?? null
  }
  return { agents, holders }
}

describe('organization model field', () => {
  it('shows a saved Claude or Codex model ahead of that tier', () => {
    const view = modelsOf([
      { id: 'claude-saved', system: 'claude', tier: 'strong', saved: 'opus' },
      { id: 'codex-saved', system: 'codex', tier: 'strong', saved: 'gpt-6.1-sol' }
    ])
    expect(view.agents).toEqual({ 'claude-saved': 'opus', 'codex-saved': 'gpt-6.1-sol' })
    expect(view.holders).toEqual(view.agents)
  })

  it('uses the tier when Claude or Codex has no saved model', () => {
    const view = modelsOf([
      { id: 'claude-tier', system: 'claude', tier: 'light' },
      { id: 'codex-tier', system: 'codex', tier: 'strong' }
    ])
    expect(view.agents).toEqual({ 'claude-tier': 'haiku', 'codex-tier': 'gpt-6.1-terra' })
    expect(view.holders).toEqual(view.agents)
  })

  it('leaves Claude and Codex empty when neither a save nor a tier exists', () => {
    const view = modelsOf([
      { id: 'claude-empty', system: 'claude' },
      { id: 'codex-empty', system: 'codex' }
    ])
    expect(view.agents).toEqual({ 'claude-empty': null, 'codex-empty': null })
    expect(view.holders).toEqual(view.agents)
  })

  it('shows the shared Hermes default for an Agent with no tier, and a saved model still wins', () => {
    const view = modelsOf([
      { id: 'hermes-tier', system: 'hermes', tier: 'strong' },
      { id: 'hermes-empty', system: 'hermes' },
      { id: 'hermes-saved', system: 'hermes', saved: 'saved-hermes' },
      { id: 'grok-light', system: 'grok', tier: 'light' },
      { id: 'grok-empty', system: 'grok' }
    ])
    expect(view.agents).toEqual({
      'hermes-tier': 'antigravity:gemini-3.8-flash-medium',
      'hermes-empty': 'antigravity:gemini-3.8-flash-medium',
      'hermes-saved': 'saved-hermes',
      'grok-light': 'grok-4.7',
      'grok-empty': 'grok-4.7'
    })
    expect(view.holders).toEqual(view.agents)
  })
})
