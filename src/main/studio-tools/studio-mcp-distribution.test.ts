import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { FLOATING_TERMINAL_WORKTREE_ID, getDefaultPersistedState } from '../../shared/constants'
import { ManagedAgentPersistence } from '../persistence/loading-store/managed-agent-persistence'
import { ManagedAgentDirectoryPersistence } from '../persistence/loading-store/managed-agent-directory-persistence'
import { NativeMcpSources } from './native-mcp-sources'
import { resolveStudioMcpDistribution, saveStudioMcpDistribution } from './studio-mcp-distribution'

function fixture(workspaceId = FLOATING_TERMINAL_WORKTREE_ID) {
  const root = mkdtempSync(join(tmpdir(), 'studio-mcp-owner-'))
  const claudePath = join(root, '.claude.json')
  writeFileSync(
    claudePath,
    JSON.stringify({ mcpServers: { notes: { command: 'fixture', args: [] } } })
  )
  const state = getDefaultPersistedState(root)
  const callbacks = { scheduleSave: vi.fn(), flushOrThrow: vi.fn() }
  const agents = new ManagedAgentPersistence(state, callbacks)
  const directory = new ManagedAgentDirectoryPersistence(state, agents, {
    ...callbacks,
    getProjects: () => []
  })
  const instance = {
    id: 'agent-a',
    displayName: 'Fixture',
    system: 'claude',
    workspaceId,
    workspacePath: root,
    createdAt: '2026-11-01T00:00:00Z',
    lastOpenedAt: null,
    tabId: null
  }
  agents.upsert(instance)
  const store = {
    getManagedAgentInstances: () => agents.getInstances(),
    getManagedAgentDirectory: () => directory.snapshot(),
    saveManagedAgentProfile: vi.fn((input: unknown) => directory.saveProfile(input))
  }
  const sources = new NativeMcpSources({
    claudePath,
    codexPath: join(root, 'config.toml'),
    hostIdentity: () => 'fixture-installation'
  })
  const binding = {
    agent: 'claude' as const,
    managedAgentId: 'agent-a',
    sessionId: 'native-session',
    cwd: root
  }
  return { store, sources, binding, instance, agents, directory, claudePath }
}

it('configures only the original profile CAS; reading the selection does not run or mutate a session', async () => {
  const f = fixture()
  const refs = (await f.sources.inventory()).servers.map((entry) => entry.ref)
  const next = await saveStudioMcpDistribution(f.store, f.sources, {
    agentId: 'agent-a',
    expectedRevision: 0,
    refs
  })
  expect(next.profiles[0]?.mcpServerRefs).toEqual(refs)
  expect(await resolveStudioMcpDistribution(f.store, f.sources, f.binding)).toEqual([
    { name: 'notes', server: { transport: 'stdio', command: 'fixture', args: [] } }
  ])
  expect(f.store.saveManagedAgentProfile).toHaveBeenCalledTimes(1)
  await expect(
    saveStudioMcpDistribution(f.store, f.sources, {
      agentId: 'agent-a',
      expectedRevision: 0,
      refs: []
    })
  ).rejects.toThrow('revision_conflict')
})

it('refuses an unknown/SSH workspace owner and a stale source before writing a profile', async () => {
  const remote = fixture('remote::/same/path')
  const remoteRefs = (await remote.sources.inventory()).servers.map((entry) => entry.ref)
  await expect(
    saveStudioMcpDistribution(remote.store, remote.sources, {
      agentId: 'agent-a',
      expectedRevision: 0,
      refs: remoteRefs
    })
  ).rejects.toThrow('studio_mcp_workspace_host_unavailable')
  expect(remote.store.saveManagedAgentProfile).not.toHaveBeenCalled()
  const f = fixture()
  const refs = (await f.sources.inventory()).servers.map((entry) => entry.ref)
  writeFileSync(f.claudePath, JSON.stringify({ mcpServers: { notes: { command: 'changed' } } }))
  await expect(
    saveStudioMcpDistribution(f.store, f.sources, { agentId: 'agent-a', expectedRevision: 0, refs })
  ).rejects.toThrow('studio_mcp_source_changed')
  expect(f.store.saveManagedAgentProfile).not.toHaveBeenCalled()
})

it('rechecks CAS after source resolution so a concurrent model/profile edit is preserved', async () => {
  const f = fixture()
  const refs = (await f.sources.inventory()).servers.map((entry) => entry.ref)
  const original = f.sources.resolve.bind(f.sources)
  vi.spyOn(f.sources, 'resolve').mockImplementationOnce(async (input, target) => {
    const result = await original(input, target)
    f.directory.saveProfile({
      agentId: 'agent-a',
      expectedRevision: 0,
      assignments: [],
      modelTier: 'light'
    })
    return result
  })
  await expect(
    saveStudioMcpDistribution(f.store, f.sources, { agentId: 'agent-a', expectedRevision: 0, refs })
  ).rejects.toThrow('revision_conflict')
  expect(f.directory.snapshot().profiles[0]).toMatchObject({ modelTier: 'light', revision: 1 })
  expect(f.directory.snapshot().profiles[0]).not.toHaveProperty('mcpServerRefs')
})

it('preserves legacy sessions without refs and refuses a foreign managed identity', async () => {
  const f = fixture()
  const resolve = vi.spyOn(f.sources, 'resolve')
  expect(await resolveStudioMcpDistribution(f.store, f.sources, f.binding)).toEqual([])
  expect(resolve).not.toHaveBeenCalled()
  await expect(
    resolveStudioMcpDistribution(f.store, f.sources, { ...f.binding, managedAgentId: 'other' })
  ).rejects.toThrow('binding_changed')
})
