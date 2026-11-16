import { beforeEach, expect, it, vi } from 'vitest'
import { registerN8nEngineHandlers } from './n8n-engine'

const state = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  trusted: true,
  connectionId: '00000000-0000-4000-8000-000000000001',
  engineConnectionId: 'n8n-tag:original',
  verify: vi.fn(),
  preview: vi.fn(),
  create: vi.fn(),
  originVerifier: vi.fn()
}))
vi.mock('electron', () => ({
  ipcMain: {
    handle: (name: string, handler: (...args: unknown[]) => unknown) =>
      state.handlers.set(name, handler)
  }
}))
vi.mock('../persistence/loading-store/user-data-path', () => ({
  getCanonicalUserDataPath: () => '/test-data'
}))
vi.mock('../workflow-n8n/n8n-engine-connection', () => ({
  N8nEngineConnection: vi.fn(function () {
    return {
      status: () => ({ settings: { connectionId: state.connectionId } }),
      client: () => ({}),
      verifiedNativeEngineIdentities: state.verify
    }
  })
}))
vi.mock('../workflow-n8n/n8n-studio-workflow-importer', () => ({
  N8nStudioWorkflowImporter: vi.fn(function () {
    return { preview: state.preview, create: state.create }
  })
}))
vi.mock('./browser-renderer-trust', () => ({
  requireTrustedBrowserRenderer: () => {
    if (!state.trusted) {
      throw new Error('untrusted_browser_renderer')
    }
  }
}))
vi.mock('../workflow-n8n/n8n-native-host', () => ({
  N8nNativeHost: class {
    setWorkflowOriginVerifier(verifier: unknown) {
      state.originVerifier(verifier)
    }
  }
}))
import { N8nNativeHost } from '../workflow-n8n/n8n-native-host'
import { N8nStudioWorkflowImporter } from '../workflow-n8n/n8n-studio-workflow-importer'

const input = {
  connectionId: '00000000-0000-4000-8000-000000000001',
  text: '{}',
  engineConnectionId: 'n8n-tag:original',
  sourceHash: `sha256:${'a'.repeat(64)}`
}
async function invoke(operation: string, request: unknown) {
  const handler = state.handlers.get(`n8nEngine:studioImports:${operation}`)
  if (!handler) {
    throw new Error('handler_missing')
  }
  return handler({}, request)
}
beforeEach(() => {
  vi.clearAllMocks()
  state.handlers.clear()
  state.trusted = true
  state.connectionId = input.connectionId
  state.verify.mockImplementation(async () => [state.engineConnectionId])
  registerN8nEngineHandlers(
    { getSettings: vi.fn(), updateSettings: vi.fn() },
    N8nNativeHost.prototype
  )
})
it('rejects stale service scope before verifying an engine or constructing any import owner', async () => {
  state.connectionId = '00000000-0000-4000-8000-000000000002'
  await expect(invoke('create', input)).rejects.toThrow('connection_changed')
  expect(state.verify).not.toHaveBeenCalled()
  expect(N8nStudioWorkflowImporter).not.toHaveBeenCalled()
})
it('retains renderer trust before parsing or creating a source import', async () => {
  state.trusted = false
  await expect(invoke('create', input)).rejects.toThrow('untrusted_browser_renderer')
  expect(state.verify).not.toHaveBeenCalled()
  expect(state.create).not.toHaveBeenCalled()
})
it('rejects an original engine identity mismatch without writing a definition', async () => {
  state.verify.mockRejectedValueOnce(new Error('n8n_execution_engine_mismatch'))
  await expect(invoke('create', input)).rejects.toThrow('engine_mismatch')
  expect(state.create).not.toHaveBeenCalled()
})
it('captures the actual verified original namespace and keeps preview separate from creation', async () => {
  await invoke('preview', { connectionId: input.connectionId, text: input.text })
  expect(state.preview).toHaveBeenCalledWith({ connectionId: input.connectionId, text: input.text })
  expect(state.create).not.toHaveBeenCalled()
  expect(N8nStudioWorkflowImporter).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
    connectionId: input.connectionId,
    engineConnectionId: state.engineConnectionId
  })
  await invoke('create', input)
  expect(state.create).toHaveBeenCalledWith(input)
})
