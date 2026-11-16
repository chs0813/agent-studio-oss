import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { PLUGIN_WORKSPACE_TERMINAL_LIMIT } from '../../shared/plugins/plugin-host-api'
import { bindPluginHostServices, type PluginRuntimeDelegate } from './plugin-host-service-bindings'
import { executePluginHostCall, type PluginHostServices } from './plugin-host-methods'
import { AgentSessionPtyWriteRefusedError } from '../../shared/agent-session-pty-write-admission'

it('does not authorize browser account access with the existing content capability', async () => {
  const services = createServices(vi.fn())
  const execute = vi.fn()
  services.accounts = { execute }
  const result = await executePluginHostCall({
    pluginId: 'agent-studio.easel',
    method: 'easel.accounts.read',
    params: { operation: 'accounts.list' },
    viaPanel: true,
    grantedCapabilities: ['content:manage', 'settings:own', 'secrets'],
    services
  })
  expect(result).toMatchObject({ ok: false, code: 'capability_denied' })
  expect(execute).not.toHaveBeenCalled()
})

function createServices(storageSet: PluginHostServices['storage']['set']): PluginHostServices {
  return {
    resolveActiveWorktreeContext: vi.fn().mockResolvedValue(null),
    listWorktreeTerminals: vi.fn().mockResolvedValue([]),
    sendTerminalText: vi.fn().mockResolvedValue({ accepted: true }),
    dispatchPluginNotification: vi.fn().mockResolvedValue({ delivered: true }),
    storage: {
      get: vi.fn(),
      set: storageSet,
      delete: vi.fn(),
      keys: vi.fn().mockReturnValue([])
    },
    secrets: {
      get: vi.fn().mockReturnValue({ ok: true, value: null }),
      set: vi.fn().mockReturnValue({ ok: true }),
      delete: vi.fn()
    },
    settings: {
      getAll: vi.fn().mockReturnValue({}),
      set: vi.fn().mockReturnValue({ ok: true })
    },
    subscribeEvents: vi.fn().mockReturnValue([])
  }
}

describe('executePluginHostCall mutation auditing', () => {
  it('projects the host-bound workspace into image services without model parameters', async () => {
    const { delegate } = createTerminalHarness([])
    const processImage = vi.fn().mockResolvedValue(undefined)
    const services = bindPluginHostServices({
      delegate,
      pluginsDataDir: join(tmpdir(), 'plugin-image-workspace-test'),
      subscribeEvents: vi.fn().mockReturnValue([]),
      executionWorkspaceSelector: 'path:bound-agent',
      workshopServices: { processImage }
    })
    const request = { operation: 'info', inputPath: 'input.png' } as const
    await services.processImage?.(request)
    expect(processImage).toHaveBeenCalledWith(request, 'path:bound-agent')
  })

  it('runs enhancement through the consented image owner and rejects forged fields', async () => {
    const services = createServices(vi.fn())
    services.processImage = vi.fn().mockResolvedValue({
      module: 'easel.image_ops',
      moduleHash: 'a'.repeat(64),
      path: 'out/enhanced.png',
      width: 96,
      height: 64,
      format: 'PNG',
      mediaType: 'image/png',
      byteLength: 120,
      sha256: `sha256:${'b'.repeat(64)}`,
      generated: true,
      enhancement: {
        sourceSha256: `sha256:${'c'.repeat(64)}`,
        originalWidth: 48,
        originalHeight: 32,
        denoiseRequested: false,
        denoiseApplied: false,
        report: '放大x2',
        diagnostics: ''
      }
    })
    const input: Parameters<typeof executePluginHostCall>[0] = {
      pluginId: 'agent-studio.easel',
      method: 'images.enhance',
      params: { inputPath: 'input.png', outputPath: 'out/enhanced.png', auto: true },
      viaPanel: true,
      grantedCapabilities: ['images:process'],
      services,
      audit: { record: vi.fn() }
    }
    expect((await executePluginHostCall(input)).ok).toBe(true)
    expect(services.processImage).toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'enhance', auto: true })
    )
    vi.mocked(services.processImage).mockClear()
    expect((await executePluginHostCall({ ...input, grantedCapabilities: [] })).ok).toBe(false)
    expect(
      (
        await executePluginHostCall({
          ...input,
          params: {
            inputPath: 'input.png',
            outputPath: 'out/enhanced.png',
            auto: true,
            workspace: '/other'
          }
        })
      ).ok
    ).toBe(false)
    expect(services.processImage).not.toHaveBeenCalled()
  })

  it('requires image consent before invoking shared processing', async () => {
    const services = createServices(vi.fn().mockReturnValue({ ok: true }))
    services.processImage = vi.fn()
    const denied = await executePluginHostCall({
      pluginId: 'agent-studio.easel',
      method: 'images.resize',
      params: { inputPath: 'source.png', outputPath: 'output.png', width: 80 },
      viaPanel: true,
      grantedCapabilities: [],
      services,
      audit: { record: vi.fn() }
    })
    expect(denied.ok).toBe(false)
    expect(services.processImage).not.toHaveBeenCalled()
  })
  it('rejects prototype-sensitive storage keys before any host service call', async () => {
    const storageSet = vi.fn().mockReturnValue({ ok: true })
    const outcome = await executePluginHostCall({
      pluginId: 'orca-samples.demo',
      method: 'storage.set',
      params: { key: '__proto__', value: 42 },
      viaPanel: false,
      grantedCapabilities: ['storage'],
      services: createServices(storageSet),
      audit: { record: vi.fn().mockResolvedValue(undefined) }
    })

    expect(outcome).toMatchObject({ ok: false, code: 'invalid_params' })
    expect(storageSet).not.toHaveBeenCalled()
  })

  it('rejects non-JSON storage values before any host service call', async () => {
    const storageSet = vi.fn().mockReturnValue({ ok: true })
    const outcome = await executePluginHostCall({
      pluginId: 'orca-samples.demo',
      method: 'storage.set',
      params: { key: 'created', value: new Date() },
      viaPanel: false,
      grantedCapabilities: ['storage'],
      services: createServices(storageSet),
      audit: { record: vi.fn().mockResolvedValue(undefined) }
    })

    expect(outcome).toMatchObject({ ok: false, code: 'invalid_params' })
    expect(storageSet).not.toHaveBeenCalled()
  })

  it('fails closed before a mutation when the audit intent cannot be recorded', async () => {
    const storageSet = vi.fn().mockReturnValue({ ok: true })
    const outcome = await executePluginHostCall({
      pluginId: 'orca-samples.demo',
      method: 'storage.set',
      params: { key: 'answer', value: 42 },
      viaPanel: false,
      grantedCapabilities: ['storage'],
      services: createServices(storageSet),
      audit: { record: vi.fn().mockRejectedValue(new Error('disk full')) }
    })

    expect(outcome).toMatchObject({ ok: false, code: 'action_failed' })
    expect(storageSet).not.toHaveBeenCalled()
  })

  it('records an intent before the mutation and its outcome afterward', async () => {
    const order: string[] = []
    const storageSet = vi.fn(() => {
      order.push('mutation')
      return { ok: true as const }
    })
    const record = vi.fn(async (entry: { outcome: string }) => {
      order.push(`audit:${entry.outcome}`)
    })

    const outcome = await executePluginHostCall({
      pluginId: 'orca-samples.demo',
      method: 'storage.set',
      params: { key: 'answer', value: 42 },
      viaPanel: false,
      grantedCapabilities: ['storage'],
      services: createServices(storageSet),
      audit: { record }
    })

    expect(outcome).toEqual({ ok: true, value: { ok: true } })
    expect(order).toEqual(['audit:attempt', 'mutation', 'audit:ok'])
  })

  it('refuses mutations when no audit writer is configured', async () => {
    const storageSet = vi.fn().mockReturnValue({ ok: true })
    const outcome = await executePluginHostCall({
      pluginId: 'orca-samples.demo',
      method: 'storage.set',
      params: { key: 'answer', value: 42 },
      viaPanel: false,
      grantedCapabilities: ['storage'],
      services: createServices(storageSet)
    })

    expect(outcome).toMatchObject({ ok: false, code: 'unavailable' })
    expect(storageSet).not.toHaveBeenCalled()
  })
})

function createTerminalHarness(terminalHandles: string[]): {
  delegate: PluginRuntimeDelegate
  services: PluginHostServices
} {
  const delegate: PluginRuntimeDelegate = {
    resolveActiveWorktreeContext: vi.fn().mockResolvedValue({
      worktreeId: 'worktree-1',
      path: '/Users/private/repo',
      branch: 'main',
      displayName: 'Repo'
    }),
    listTerminals: vi.fn().mockResolvedValue({
      terminals: terminalHandles.map((handle) => ({ handle, title: null }))
    }),
    sendTerminal: vi.fn().mockResolvedValue({ accepted: true }),
    dispatchPluginNotification: vi.fn().mockResolvedValue({ delivered: true })
  }
  return {
    delegate,
    services: bindPluginHostServices({
      delegate,
      pluginsDataDir: join(tmpdir(), 'plugin-host-methods-test'),
      subscribeEvents: vi.fn().mockReturnValue([])
    })
  }
}

async function sendTerminalText(
  services: PluginHostServices,
  terminalId: string
): ReturnType<typeof executePluginHostCall> {
  return executePluginHostCall({
    pluginId: 'orca-samples.demo',
    method: 'terminal.sendText',
    params: { terminalId, text: 'echo hi', enter: true },
    viaPanel: true,
    grantedCapabilities: ['terminal:send'],
    services,
    audit: { record: vi.fn().mockResolvedValue(undefined) }
  })
}

describe('terminal.sendText explicit worktree routing', () => {
  it('performs one bounded list and zero sends when the terminal is outside the worktree', async () => {
    const { delegate, services } = createTerminalHarness(['terminal:local:other'])

    const outcome = await sendTerminalText(services, 'terminal:ssh:requested')

    expect(outcome).toMatchObject({ ok: false, code: 'action_failed' })
    expect(delegate.resolveActiveWorktreeContext).toHaveBeenCalledTimes(1)
    expect(delegate.listTerminals).toHaveBeenCalledTimes(1)
    expect(delegate.listTerminals).toHaveBeenCalledWith(
      'id:worktree-1',
      PLUGIN_WORKSPACE_TERMINAL_LIMIT,
      { includeVisualLayouts: false }
    )
    expect(delegate.sendTerminal).not.toHaveBeenCalled()
  })

  it.each(['terminal:local:one', 'terminal:ssh:opaque-provider-id'])(
    'performs one bounded list and one send for provider-agnostic id %s',
    async (terminalId) => {
      const { delegate, services } = createTerminalHarness([terminalId])

      const outcome = await sendTerminalText(services, terminalId)

      expect(outcome).toEqual({ ok: true, value: { accepted: true } })
      expect(delegate.resolveActiveWorktreeContext).toHaveBeenCalledTimes(1)
      expect(delegate.listTerminals).toHaveBeenCalledTimes(1)
      expect(delegate.listTerminals).toHaveBeenCalledWith(
        'id:worktree-1',
        PLUGIN_WORKSPACE_TERMINAL_LIMIT,
        { includeVisualLayouts: false }
      )
      expect(delegate.sendTerminal).toHaveBeenCalledTimes(1)
      expect(delegate.sendTerminal).toHaveBeenCalledWith(terminalId, {
        text: 'echo hi',
        enter: true
      })
      expect(vi.mocked(delegate.listTerminals).mock.invocationCallOrder[0]!).toBeLessThan(
        vi.mocked(delegate.sendTerminal).mock.invocationCallOrder[0]!
      )
    }
  )

  it('bounds workspace.readContext and omits the provider path', async () => {
    const handles = Array.from(
      { length: PLUGIN_WORKSPACE_TERMINAL_LIMIT + 10 },
      (_, index) => `terminal:local:${index}`
    )
    const { delegate, services } = createTerminalHarness(handles)

    const outcome = await executePluginHostCall({
      pluginId: 'orca-samples.demo',
      method: 'workspace.readContext',
      params: {},
      viaPanel: true,
      grantedCapabilities: ['workspace:read'],
      services
    })

    expect(outcome).toMatchObject({
      ok: true,
      value: { branch: 'main', displayName: 'Repo' }
    })
    expect(outcome).not.toHaveProperty('value.path')
    expect(outcome).not.toHaveProperty('value.worktreeId')
    expect(outcome.ok && (outcome.value as { terminals: unknown[] }).terminals).toHaveLength(
      PLUGIN_WORKSPACE_TERMINAL_LIMIT
    )
    expect(delegate.listTerminals).toHaveBeenCalledTimes(1)
  })
})

describe('terminal.sendText under a refusing agent-session lease', () => {
  it('reports who holds the session instead of an accepted-looking result', async () => {
    const { delegate, services } = createTerminalHarness(['terminal:local:one'])
    vi.mocked(delegate.sendTerminal).mockRejectedValue(
      new AgentSessionPtyWriteRefusedError({
        code: 'agent_session_conflict',
        sessionId: 'session-alpha-1',
        ownerRuntimeKind: 'native',
        handoffStage: null,
        ownerPid: 4242,
        runtimeFence: 7
      })
    )

    const outcome = await sendTerminalText(services, 'terminal:local:one')

    expect(outcome).toMatchObject({ ok: false, code: 'action_failed' })
    expect(outcome.ok ? '' : outcome.error).toContain('session-alpha-1')
    expect(outcome.ok ? '' : outcome.error).toContain('native chat')
  })

  it('sends unchanged when no lease refuses, which is every plugin send today', async () => {
    const { delegate, services } = createTerminalHarness(['terminal:local:one'])

    const outcome = await sendTerminalText(services, 'terminal:local:one')

    expect(outcome).toEqual({ ok: true, value: { accepted: true } })
    expect(delegate.sendTerminal).toHaveBeenCalledTimes(1)
  })
})
