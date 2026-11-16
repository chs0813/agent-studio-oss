import { describe, expect, it, vi } from 'vitest'
import { N8nStudioWorkflowImporter } from './n8n-studio-workflow-importer'
import type { N8nNativeHost } from './n8n-native-host'
import type { N8nEngineClient } from './n8n-engine-client'
import { studioSequenceSource } from './n8n-studio-sequence.fixture'

const scope = {
  connectionId: '00000000-0000-4000-8000-000000000001',
  engineConnectionId: 'n8n-tag:original-service'
}
function fixture() {
  const source = {
    schemaVersion: 2,
    workflowId: 'existing-flow',
    version: 3,
    lifecycle: 'published',
    title: 'Existing flow',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    createdAt: '2026-10-05T00:00:00.000Z',
    updatedAt: '2026-10-05T00:00:00.000Z',
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      {
        id: 'task',
        type: 'agent_task',
        typeVersion: 1,
        title: 'Task',
        config: {
          target: { mode: 'fixed_agent', agentId: 'original-agent' },
          promptTemplate: 'Read the existing workspace.',
          bindings: {},
          output: { mode: 'reply_ref' },
          retryPolicy: { maxAttempts: 1, backoff: 'none' }
        }
      },
      { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
    ],
    edges: [
      {
        id: 'a',
        source: { nodeId: 'start', port: 'output' },
        target: { nodeId: 'task', port: 'input' }
      },
      {
        id: 'b',
        source: { nodeId: 'task', port: 'result' },
        target: { nodeId: 'end', port: 'input' }
      }
    ]
  }
  const status: ReturnType<N8nNativeHost['status']> = {
    running: true,
    connectionId: 'bridge-epoch',
    bridgeUrl: 'http://127.0.0.1:3210',
    protectionGap: null,
    capabilities: { task: true, status: true, cancel: true, retry: true, output: true }
  }
  const agents: ReturnType<N8nNativeHost['workflowAgents']> = [
    { id: 'original-agent', displayName: 'Original Agent', system: 'codex', available: true }
  ]
  const host = {
    ensureCallbackReady: vi.fn(async () => {}),
    status: vi.fn(() => status),
    workflowAgents: vi.fn(() => agents),
    credentialForN8n: vi.fn<N8nNativeHost['credentialForN8n']>().mockReturnValue({
      id: 'bridge',
      name: 'Bridge',
      type: 'httpHeaderAuth',
      data: { name: 'Authorization', value: 'private-token' }
    })
  }
  const client = {
    installNativeBridgeCredential: vi
      .fn<N8nEngineClient['installNativeBridgeCredential']>()
      .mockResolvedValue({ id: 'bridge', name: 'Bridge', type: 'httpHeaderAuth' }),
    createWorkflow: vi
      .fn<N8nEngineClient['createWorkflow']>()
      .mockResolvedValue({ id: 'new-flow', name: 'Existing flow', active: false })
  }
  const importer = new N8nStudioWorkflowImporter(host, client, scope)
  const request = { connectionId: scope.connectionId, text: JSON.stringify(source) }
  const preview = importer.preview(request)
  const createRequest = {
    ...request,
    engineConnectionId: preview.engineConnectionId,
    sourceHash: preview.sourceHash
  }
  return { source, status, agents, host, client, importer, request, preview, createRequest }
}
describe('Studio source import into the original n8n owner', () => {
  it('requires actual listener evidence again after credential preparation', async () => {
    const f = fixture()
    Object.assign(f.status, { canPrepare: true })
    f.client.installNativeBridgeCredential.mockImplementation(async () => {
      f.status.running = false
      return { id: 'bridge', name: 'Bridge', type: 'httpHeaderAuth' }
    })
    await expect(f.importer.create(f.createRequest)).rejects.toThrow(
      'n8n_studio_import_dependencies_changed'
    )
    expect(f.client.createWorkflow).not.toHaveBeenCalled()
  })
  it('keeps configured idle preview passive while allowing the actual create action to prepare callbacks', async () => {
    const f = fixture()
    Object.assign(f.status, { running: false, bridgeUrl: null, canPrepare: true })
    f.host.ensureCallbackReady.mockImplementation(async () => {
      f.status.running = true
      f.status.bridgeUrl = 'http://127.0.0.1:3210'
    })
    expect(f.importer.preview(f.request).ready).toBe(true)
    expect(f.host.ensureCallbackReady).not.toHaveBeenCalled()
    await f.importer.create(f.createRequest)
    expect(f.host.ensureCallbackReady).toHaveBeenCalledOnce()
    expect(f.client.createWorkflow).toHaveBeenCalledOnce()
  })
  it('checks every stage Agent before importing rather than admitting only the first available one', async () => {
    const f = fixture()
    const source = studioSequenceSource()
    for (const node of source.nodes.filter((node) => node.type === 'agent_task')) {
      node.config.target = { mode: 'fixed_agent', agentId: 'original-agent' }
    }
    source.nodes[3].config.target = { mode: 'fixed_agent', agentId: 'second-agent' }
    const request = { connectionId: scope.connectionId, text: JSON.stringify(source) }
    const missing = f.importer.preview(request)
    expect(missing.ready).toBe(false)
    expect(missing.agents).toEqual([f.agents[0], null, f.agents[0]])
    await expect(
      f.importer.create({
        ...request,
        sourceHash: missing.sourceHash,
        engineConnectionId: scope.engineConnectionId
      })
    ).rejects.toThrow('dependencies_unavailable')
    expect(f.client.installNativeBridgeCredential).not.toHaveBeenCalled()
    f.agents.push({
      id: 'second-agent',
      displayName: 'Second Agent',
      system: 'hermes',
      available: true
    })
    const available = f.importer.preview(request)
    expect(available.ready).toBe(true)
    await f.importer.create({
      ...request,
      sourceHash: available.sourceHash,
      engineConnectionId: scope.engineConnectionId
    })
    expect(f.client.createWorkflow).toHaveBeenCalledOnce()
  })
  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw'] as const)(
    'preserves the selected original %s Agent without creating or changing its configuration',
    async (system) => {
      const f = fixture()
      f.agents[0].system = system
      expect(f.importer.preview(f.request).agent?.system).toBe(system)
      await f.importer.create(f.createRequest)
      expect(f.agents[0]).toEqual({
        id: 'original-agent',
        displayName: 'Original Agent',
        system,
        available: true
      })
    }
  )
  it('previews source version and original Agent without installing credentials or admitting work', () => {
    const f = fixture()
    expect(f.preview).toMatchObject({
      ...scope,
      workflowId: 'existing-flow',
      version: 3,
      agent: { id: 'original-agent', available: true },
      ready: true
    })
    expect(f.preview.sourceHash).toMatch(/^sha256:[a-f0-9]{64}$/)
    expect(f.preview.sourcePlanHash).toMatch(/^sha256:/)
    expect(f.host.credentialForN8n).not.toHaveBeenCalled()
    expect(f.client.installNativeBridgeCredential).not.toHaveBeenCalled()
    expect(f.client.createWorkflow).not.toHaveBeenCalled()
    expect(JSON.stringify(f.preview)).not.toContain('private-token')
  })
  it('creates an inactive definition with original scope and durable source provenance', async () => {
    const f = fixture()
    await expect(f.importer.create(f.createRequest)).resolves.toMatchObject({ active: false })
    const graph = f.client.createWorkflow.mock.calls[0][0]
    expect(
      graph.nodes.find((node) => node.name === 'Native task identity')?.parameters
    ).toMatchObject({
      assignments: {
        assignments: expect.arrayContaining([
          expect.objectContaining({ name: 'engineConnectionId', value: scope.engineConnectionId })
        ])
      }
    })
    expect(graph.nodes[0].notes).toContain(f.preview.sourcePlanHash)
    expect(graph.nodes[0].notes).toContain('existing-flow')
    expect(JSON.stringify(graph)).not.toContain('private-token')
    expect(JSON.parse(f.request.text)).toEqual(f.source)
  })
  it.each(['connectionId', 'engineConnectionId', 'sourceHash'])(
    'rejects changed %s before mutation',
    async (field) => {
      const f = fixture()
      const value =
        field === 'connectionId'
          ? '00000000-0000-4000-8000-000000000002'
          : field === 'sourceHash'
            ? `sha256:${'f'.repeat(64)}`
            : 'changed'
      await expect(f.importer.create({ ...f.createRequest, [field]: value })).rejects.toThrow()
      expect(f.client.installNativeBridgeCredential).not.toHaveBeenCalled()
      expect(f.client.createWorkflow).not.toHaveBeenCalled()
    }
  )
  it('blocks unavailable Agent or disabled bridge and does not create replacement Agents', async () => {
    const f = fixture()
    f.agents[0].available = false
    expect(f.importer.preview(f.request).ready).toBe(false)
    await expect(f.importer.create(f.createRequest)).rejects.toThrow('dependencies_unavailable')
    f.agents[0].available = true
    f.status.running = false
    expect(f.importer.preview(f.request).ready).toBe(false)
    await expect(f.importer.create(f.createRequest)).rejects.toThrow('dependencies_unavailable')
    expect(f.client.installNativeBridgeCredential).not.toHaveBeenCalled()
  })
  it('rejects unsupported source semantics before any credential write', async () => {
    const f = fixture()
    const text = f.request.text.replace('"maxAttempts":1', '"maxAttempts":2')
    expect(() => f.importer.preview({ ...f.request, text })).toThrow('config_unsupported')
    await expect(f.importer.create({ ...f.createRequest, text })).rejects.toThrow()
    expect(f.client.installNativeBridgeCredential).not.toHaveBeenCalled()
  })
  it.each(['bridge', 'agent'])(
    'rechecks %s after asynchronous credential installation',
    async (change) => {
      const f = fixture()
      f.client.installNativeBridgeCredential.mockImplementation(async () => {
        if (change === 'bridge') {
          f.status.bridgeUrl = 'http://127.0.0.1:3211'
        } else {
          f.agents[0].available = false
        }
        return { id: 'bridge', name: 'Bridge', type: 'httpHeaderAuth' }
      })
      await expect(f.importer.create(f.createRequest)).rejects.toThrow('dependencies_changed')
      expect(f.client.createWorkflow).not.toHaveBeenCalled()
    }
  )
})
