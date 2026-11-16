import { beforeEach, expect, it, vi } from 'vitest'
import { registerN8nTemplateMigrationHandlers } from './n8n-template-migration'
import { N8nEngineClient } from '../workflow-n8n/n8n-engine-client'
import { buildN8nNativeAgentWorkflow } from '../workflow-n8n/n8n-native-task-workflow'

const state = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  trusted: true
}))
vi.mock('electron', () => ({
  ipcMain: {
    handle: (name: string, handler: (...args: unknown[]) => unknown) =>
      state.handlers.set(name, handler)
  }
}))
vi.mock('./browser-renderer-trust', () => ({
  requireTrustedBrowserRenderer: () => {
    if (!state.trusted) {
      throw new Error('untrusted_browser_renderer')
    }
  }
}))
beforeEach(() => {
  state.handlers.clear()
  state.trusted = true
})
function fixture() {
  const connectionId = '00000000-0000-4000-8000-000000000001'
  const bridge = {
    running: true,
    bridgeUrl: 'http://127.0.0.1:3210',
    connectionId: 'original-host',
    protectionGap: null,
    capabilities: { task: true, status: true, cancel: true, retry: true, output: true }
  }
  const credential = {
    id: 'bridge',
    name: 'Original bridge',
    type: 'httpHeaderAuth' as const,
    data: { name: 'Authorization', value: 'fixture-private-token' }
  }
  const workflow = {
    ...buildN8nNativeAgentWorkflow({
      workflowId: 'original',
      title: 'Original',
      prompt: 'Prompt',
      managedAgentId: 'agent',
      sourceNodeId: 'studio-native-agent',
      engineConnectionId: 'original-engine',
      url: bridge.bridgeUrl,
      auth: { kind: 'credential', id: credential.id, name: credential.name }
    }),
    versionId: '11111111-1111-4111-8111-111111111111'
  }
  const client = new N8nEngineClient('https://engine.example', 'fixture-key')
  const read = vi.spyOn(client, 'getWorkflow').mockResolvedValue(workflow)
  const save = vi.spyOn(client, 'saveWorkflowDraft')
  const publish = vi.spyOn(client, 'publishWorkflowVersion').mockResolvedValue({
    id: workflow.id,
    name: workflow.name,
    active: true,
    versionId: workflow.versionId,
    activeVersionId: workflow.versionId
  })
  const install = vi
    .spyOn(client, 'installNativeBridgeCredential')
    .mockResolvedValue({ id: credential.id, name: credential.name, type: credential.type })
  const settings = { connectionId, baseUrl: 'https://engine.example' }
  const publication = vi.fn(async () => ({
    status: 'published' as const,
    liveVersionId: workflow.versionId,
    pendingVersionId: null
  }))
  const verify = vi.fn(async () => ['original-engine'])
  registerN8nTemplateMigrationHandlers(
    {
      status: () => ({ settings, hasCredential: true, protectionGap: null }),
      client: () => client,
      verifiedNativeEngineIdentities: verify
    },
    { status: () => bridge, credentialForN8n: () => credential },
    async (action) => action(),
    publication
  )
  const invoke = (operation: string, input: unknown) => {
    const handler = state.handlers.get(`n8nEngine:templateMigrations:${operation}`)
    if (!handler) {
      throw new Error('handler_missing')
    }
    return handler({}, input)
  }
  return {
    invoke,
    read,
    save,
    publish,
    install,
    verify,
    publication,
    settings,
    bridge,
    credential,
    workflow,
    input: { connectionId, workflowId: workflow.id }
  }
}
it('requires trusted renderer and valid scope before reading or saving', async () => {
  const f = fixture()
  state.trusted = false
  await expect(f.invoke('preview', f.input)).rejects.toThrow('untrusted_browser_renderer')
  await expect(f.invoke('saveDraft', f.input)).rejects.toThrow('untrusted_browser_renderer')
  await expect(f.invoke('publishDraft', f.input)).rejects.toThrow('untrusted_browser_renderer')
  state.trusted = true
  await expect(f.invoke('preview', { ...f.input, connectionId: 'invalid' })).rejects.toThrow()
  expect(f.verify).not.toHaveBeenCalled()
  expect(f.read).not.toHaveBeenCalled()
  expect(f.save).not.toHaveBeenCalled()
})

it('refreshes the original native bridge credential before publishing an exact version', async () => {
  const f = fixture()
  const request = { ...f.input, sourceVersionId: f.workflow.versionId, sourceHash: 'unused' }
  const preview = await f.invoke('preview', f.input)
  if (
    !preview ||
    typeof preview !== 'object' ||
    !('sourceHash' in preview) ||
    typeof preview.sourceHash !== 'string'
  ) {
    throw new Error('fixture_preview_missing')
  }
  await f.invoke('publishDraft', { ...request, sourceHash: preview.sourceHash })
  expect(f.install).toHaveBeenCalledExactlyOnceWith(f.credential)
  expect(f.publish).toHaveBeenCalledExactlyOnceWith(f.workflow.id, f.workflow.versionId)
})
it('rejects changed service or bridge after an asynchronous original workflow read', async () => {
  const f = fixture()
  f.read.mockImplementationOnce(async () => {
    f.bridge.connectionId = 'new-host'
    return f.workflow
  })
  await expect(f.invoke('preview', f.input)).rejects.toThrow('n8n_template_connection_changed')
  f.settings.connectionId = '00000000-0000-4000-8000-000000000002'
  await expect(f.invoke('preview', f.input)).rejects.toThrow('n8n_template_connection_changed')
  expect(f.save).not.toHaveBeenCalled()
})
it('uses the original verified engine and host and refuses an unavailable bridge', async () => {
  const f = fixture()
  await expect(f.invoke('preview', f.input)).resolves.toMatchObject({
    workflowId: 'original',
    waits: [],
    enableProgress: false
  })
  f.bridge.running = false
  await expect(f.invoke('preview', f.input)).rejects.toThrow('n8n_template_bridge_unavailable')
})

it('scopes the original publication reader and rejects a host change while observing it', async () => {
  const f = fixture()
  await expect(f.invoke('preview', f.input)).resolves.toMatchObject({
    publication: { status: 'published', liveVersionId: f.workflow.versionId }
  })
  expect(f.publication).toHaveBeenCalledExactlyOnceWith(f.input.connectionId, f.workflow.id)
  f.publication.mockImplementationOnce(async () => {
    f.bridge.connectionId = 'changed-host'
    return { status: 'published', liveVersionId: f.workflow.versionId, pendingVersionId: null }
  })
  await expect(f.invoke('preview', f.input)).rejects.toThrow('n8n_template_connection_changed')
  expect(f.publish).not.toHaveBeenCalled()
})
