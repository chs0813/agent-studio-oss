import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmpdir } from 'node:os'
import { z } from 'zod'
import { eraseRpcMethods, type RpcContext, type RpcMethod } from '../core'
import { PluginService } from '../../../plugins/plugin-service'
import { PLUGIN_METHODS, setPluginServiceForRpc } from './plugins'

const SESSION_TOKEN = 's'.repeat(43)
const operationList = z.array(
  z.object({ operation: z.string(), access: z.string(), hostMethod: z.string() })
)

function method(name: string): RpcMethod {
  const found = eraseRpcMethods(PLUGIN_METHODS).find((entry) => entry.name === name)
  if (!found) {
    throw new Error(`missing ${name}`)
  }
  if ('stream' in found) {
    throw new Error(`${name} is streaming`)
  }
  return found
}

function context(connectionId?: string): RpcContext {
  return { runtime: {} as RpcContext['runtime'], connectionId, clientId: 'paired-device' }
}

afterEach(() => setPluginServiceForRpc(null))

describe('plugin panel serve RPC identity', () => {
  it('leaves the raw panel envelope for session resolution and admission', () => {
    const schema = method('plugins.panelAction').params!

    expect(
      schema.safeParse({
        pluginId: 'orca-samples.other',
        unexpected: 'x'.repeat(100_000)
      }).success
    ).toBe(true)
  })

  it('binds panel loading and actions to the same runtime connection owner', async () => {
    const service = new PluginService({
      userDataPath: tmpdir(),
      hostVersion: '1.0.0',
      isPluginSystemEnabled: () => true,
      getDisabledPlugins: () => [],
      getPluginConsents: () => ({}),
      getDevPluginPaths: () => []
    })
    vi.spyOn(service, 'whenReady').mockResolvedValue(undefined)
    vi.spyOn(service, 'executeHostCall').mockResolvedValue({
      ok: true,
      value: { kind: 'video_gates' }
    })
    vi.spyOn(service.panels, 'open').mockResolvedValue({
      html: '<p>panel</p>',
      sessionToken: SESSION_TOKEN
    })
    vi.spyOn(service.panels, 'execute').mockResolvedValue({ ok: true, value: { branch: 'main' } })
    vi.spyOn(service.panels, 'bindOwnerSignal').mockImplementation(() => {})
    vi.spyOn(service.panels, 'revokeOwner').mockImplementation(() => {})
    setPluginServiceForRpc(service)
    const rpcContext = context('connection-one')

    await expect(
      method('plugins.readPanelEntry').handler(
        { pluginKey: 'orca-samples.demo', panelId: 'dashboard' },
        rpcContext
      )
    ).resolves.toEqual({ html: '<p>panel</p>', sessionToken: SESSION_TOKEN })
    expect(service.panels.open).toHaveBeenCalledWith(
      'runtime:connection-one',
      'orca-samples.demo',
      'dashboard'
    )

    await expect(
      method('plugins.panelAction').handler(
        { sessionToken: SESSION_TOKEN, action: 'workspace.readContext', params: {} },
        rpcContext
      )
    ).resolves.toEqual({ outcome: { ok: true, value: { branch: 'main' } } })
    expect(service.panels.execute).toHaveBeenCalledWith('runtime:connection-one', {
      sessionToken: SESSION_TOKEN,
      action: 'workspace.readContext',
      params: {}
    })
    const executeHostCall = vi.mocked(service.executeHostCall)
    const request = {
      operation: 'videogates.run',
      outputPath: 'outputs/gates.json',
      manifestPath: 'outputs/metadata.json',
      designApproval: { workflowRunId: 'current-run', nodeId: 'verify' }
    }
    const entry = method('factory.call')
    const params = entry.params!.parse({ workspace: 'path:/original-workspace', request })
    await expect(entry.handler(params, context())).resolves.toEqual({
      ok: true,
      value: { kind: 'video_gates' }
    })
    expect(executeHostCall).toHaveBeenCalledWith('agent-studio.easel', 'content.write', request, {
      viaPanel: true,
      executionWorkspaceSelector: 'path:/original-workspace'
    })
    expect(entry.params!.safeParse({ workspace: '', request }).success).toBe(false)
    await entry.handler(
      entry.params!.parse({
        workspace: 'path:/original-workspace',
        request: { operation: 'image.resize', inputPath: 'a.png', width: 10 }
      }),
      context()
    )
    expect(executeHostCall).toHaveBeenLastCalledWith(
      'agent-studio.easel',
      'images.process',
      { operation: 'resize', inputPath: 'a.png', width: 10 },
      { viaPanel: true, executionWorkspaceSelector: 'path:/original-workspace' }
    )
    await expect(
      entry.handler(
        entry.params!.parse({ workspace: 'path:/w', request: { operation: 'nope.run' } }),
        context()
      )
    ).rejects.toThrow('Unknown factory operation: nope.run')
    executeHostCall.mockResolvedValue({
      ok: false,
      code: 'capability_denied',
      error: 'Consent required'
    })
    await expect(entry.handler(params, context())).resolves.toEqual({
      ok: false,
      code: 'capability_denied',
      error: 'Consent required'
    })
    await service.dispose()
  })

  it('lists the factory operations derived from the host schemas', async () => {
    const entry = method('factory.operations')
    const all = operationList.parse(await entry.handler(entry.params!.parse(null), context()))
    expect(all).toContainEqual({
      operation: 'videogates.run',
      access: 'write',
      hostMethod: 'content.write'
    })
    expect(all).toContainEqual({
      operation: 'profiles.list',
      access: 'read',
      hostMethod: 'content.read'
    })
    expect(all).toContainEqual({
      operation: 'image.resize',
      access: 'write',
      hostMethod: 'images.process'
    })
    expect(new Set(all.map((item) => item.operation)).size).toBe(all.length)
    const reads = operationList.parse(
      await entry.handler(entry.params!.parse({ access: 'read', prefix: 'profiles.' }), context())
    )
    expect(reads.length).toBeGreaterThan(0)
    expect(reads.every((item) => item.operation.startsWith('profiles.'))).toBe(true)
  })
})
