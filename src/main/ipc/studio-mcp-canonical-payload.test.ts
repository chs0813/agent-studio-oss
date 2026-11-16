import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'
import type { StudioToolsApi } from '../../preload/api/studio-tools-bridge'
import { StudioMcpDistributionSchema, StudioMcpRegisterSchema } from '../../shared/studio-mcp'
import { FLOATING_TERMINAL_WORKTREE_ID, getDefaultPersistedState } from '../../shared/constants'
import { ManagedAgentPersistence } from '../persistence/loading-store/managed-agent-persistence'
import { ManagedAgentDirectoryPersistence } from '../persistence/loading-store/managed-agent-directory-persistence'
import { NativeMcpSources } from '../studio-tools/native-mcp-sources'
import { setTrustedBrowserRendererWebContentsId } from './browser-renderer-trust'

const mocks = vi.hoisted(() => ({ handle: vi.fn() }))
vi.mock('electron', () => ({ ipcMain: { handle: mocks.handle } }))
import { registerStudioToolsHandlers } from './studio-tools'

function trustedEvent() {
  const mainFrame = {}
  return {
    sender: {
      id: 7,
      mainFrame,
      isDestroyed: () => false,
      getType: () => 'window',
      getURL: () => 'file:///studio/index.html'
    },
    senderFrame: mainFrame
  }
}
function handler(channel: string) {
  const entry = mocks.handle.mock.calls.find(([name]) => name === channel)
  if (!entry) {
    throw new Error(`missing_handler:${channel}`)
  }
  return entry[1]
}
beforeEach(() => {
  vi.clearAllMocks()
  setTrustedBrowserRendererWebContentsId(7)
})

it('passes the canonical page payload through strict schemas to original native and profile CAS', async () => {
  const root = mkdtempSync(join(tmpdir(), 'studio-mcp-canonical-'))
  const claudePath = join(root, '.claude.json')
  const state = getDefaultPersistedState(root)
  const callbacks = { scheduleSave: vi.fn(), flushOrThrow: vi.fn() }
  const agents = new ManagedAgentPersistence(state, callbacks)
  const directory = new ManagedAgentDirectoryPersistence(state, agents, {
    ...callbacks,
    getProjects: () => []
  })
  agents.upsert({
    id: 'stable-mcp-fixture',
    displayName: 'Fixture',
    system: 'claude',
    workspaceId: FLOATING_TERMINAL_WORKTREE_ID,
    workspacePath: root,
    createdAt: '2026-11-01T00:00:00Z',
    lastOpenedAt: null,
    tabId: null
  })
  const store = {
    getManagedAgentInstances: () => agents.getInstances(),
    getManagedAgentDirectory: () => directory.snapshot(),
    saveManagedAgentProfile: (input: unknown) => directory.saveProfile(input)
  }
  const sources = new NativeMcpSources({
    claudePath,
    codexPath: join(root, 'config.toml'),
    hostIdentity: () => 'canonical-fixture'
  })
  registerStudioToolsHandlers(store, sources)
  const event = trustedEvent()
  const source = (await sources.inventory()).sources.find((entry) => entry.provider === 'claude')
  if (!source) {
    throw new Error('missing_fixture_source')
  }
  const registration: Parameters<StudioToolsApi['registerMcpServer']>[0] = {
    sourceId: source.id,
    expectedRevision: source.revision,
    name: 'notes',
    server: { transport: 'stdio', command: 'fixture-server', args: [] }
  }
  expect(StudioMcpRegisterSchema.parse(registration)).toEqual(registration)
  await handler('studioTools:registerMcpServer')(event, registration)
  expect(JSON.parse(readFileSync(claudePath, 'utf8'))).toMatchObject({
    mcpServers: { notes: { command: 'fixture-server' } }
  })
  const refs = (await sources.inventory()).servers.map((entry) => entry.ref)
  const distribution: Parameters<StudioToolsApi['saveMcpDistribution']>[0] = {
    agentId: 'stable-mcp-fixture',
    expectedRevision: 0,
    refs
  }
  expect(StudioMcpDistributionSchema.parse(distribution)).toEqual(distribution)
  await handler('studioTools:saveMcpDistribution')(event, distribution)
  expect(directory.snapshot().profiles[0]).toMatchObject({ revision: 1, mcpServerRefs: refs })
  directory.saveRole({ name: 'Unrelated role', responsibilities: '', expectedRevision: 1 })
  expect(directory.snapshot().revision).toBe(2)
  expect(directory.snapshot().profiles[0]?.revision).toBe(1)
  await expect(
    handler('studioTools:saveMcpDistribution')(event, {
      ...distribution,
      expectedRevision: 2,
      refs: []
    })
  ).rejects.toThrow('profile_revision_conflict')
  await handler('studioTools:saveMcpDistribution')(event, {
    ...distribution,
    expectedRevision: 1,
    refs: []
  })
  expect(directory.snapshot().profiles[0]?.mcpServerRefs).toEqual([])
  expect(
    StudioMcpRegisterSchema.safeParse({ ...registration, expectedSourceRevision: source.revision })
      .success
  ).toBe(false)
  expect(
    StudioMcpDistributionSchema.safeParse({ ...distribution, expectedProfileRevision: 0 }).success
  ).toBe(false)
})
