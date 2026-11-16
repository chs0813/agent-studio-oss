import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { AcpSessionControls } from './acp-session-controls'
import { WorkBuddyAcpBridge } from './workbuddy-acp-bridge'
import { WorkBuddyAcpSessionAdapter } from './workbuddy-acp'
import { resolveWorkBuddyRuntime } from './workbuddy-runtime'

const runNative =
  process.platform === 'darwin' && process.env.ORCA_WORKBUDDY_NATIVE_CONTROL_CANARY === '1'

class OriginalControlCanaryBridge extends WorkBuddyAcpBridge {
  readonly requests = vi.spyOn(this.connection, 'request')

  async originalReadback(): Promise<unknown> {
    const snapshot = await this.connection.request(
      'session/load',
      this.setup(this.binding.sessionId)
    )
    this.controls.remember(snapshot)
    return snapshot
  }

  originalLegacyControls(snapshot: unknown): AcpSessionControls {
    const controls = new AcpSessionControls(this.binding, {
      request: (method, params) => this.connection.request(method, params),
      sessionId: () => this.binding.sessionId,
      busy: () => false,
      changed: () => undefined
    })
    controls.remember(snapshot)
    return controls
  }
}

const nativeModels = z.object({
  models: z.object({
    currentModelId: z.string(),
    availableModels: z
      .array(
        z.object({
          modelId: z.string(),
          name: z.string(),
          description: z.string().nullish()
        })
      )
      .min(2)
  })
})

describe.skipIf(!runNative)('installed WorkBuddy original control protocol', () => {
  it('uses the session bridge and one original SID without a model turn', async () => {
    const home = await mkdtemp(join(tmpdir(), 'studio-workbuddy-native-controls-'))
    let bridge: OriginalControlCanaryBridge | null = null
    let adapter: WorkBuddyAcpSessionAdapter | null = null
    try {
      const cwd = join(home, 'workspace')
      await mkdir(cwd)
      const runtime = await resolveWorkBuddyRuntime({
        resourcesPath: '/Applications/WorkBuddy AI.app/Contents/Resources',
        executablePath: '/Applications/WorkBuddy AI.app/Contents/MacOS/Electron',
        homePath: home
      })
      bridge = new OriginalControlCanaryBridge(
        { agent: 'workbuddy', sessionId: '', cwd },
        runtime,
        {
          requestTimeoutMs: 20_000,
          env: { ...process.env, CODEBUDDY_REMOTE_CONFIG_DISABLED: '1' }
        },
        () => undefined
      )
      const created = await bridge.create()
      const resumed = await bridge.resume()
      expect(resumed.runtimeSessionId).toBe(created.runtimeSessionId)
      const original = nativeModels.parse(await bridge.originalReadback())
      const legacy = bridge.originalLegacyControls({ models: original.models })
      const selected = original.models.availableModels.find(
        (model) => model.modelId !== original.models.currentModelId
      )
      expect(selected).toBeDefined()
      if (!selected) {
        throw new Error('WorkBuddy native model catalog has no alternate')
      }
      await legacy.set('model', selected.modelId)
      expect(nativeModels.parse(await bridge.originalReadback()).models.currentModelId).toBe(
        selected.modelId
      )
      await legacy.set('model', original.models.currentModelId)
      expect(nativeModels.parse(await bridge.originalReadback()).models.currentModelId).toBe(
        original.models.currentModelId
      )
      await writeFile(
        '/tmp/studio-workbuddy-model-live-proof-20261010.json',
        JSON.stringify({
          source: 'installed-workbuddy-isolated-acp-session',
          observedAt: new Date().toISOString(),
          nativeModelCount: original.models.availableModels.length,
          legacySetModelAndOriginalReadback: true,
          restoredOriginalModel: true,
          modelTurns: 0,
          originalDesktopSessionUsed: false
        })
      )
      expect(
        bridge.controls.read().options.find((option) => option.id === 'multitask')?.kind
      ).toEqual({
        type: 'boolean',
        currentValue: false
      })
      for (const value of [true, false]) {
        await bridge.controls.set('multitask', value)
        await bridge.originalReadback()
        expect(
          bridge.controls.read().options.find((option) => option.id === 'multitask')?.kind
        ).toEqual({
          type: 'boolean',
          currentValue: value
        })
      }
      expect(bridge.requests.mock.calls.map(([method]) => method)).not.toContain('session/prompt')
      await bridge.close()
      expect(bridge.isQuarantined()).toBe(true)
      bridge = new OriginalControlCanaryBridge(
        { agent: 'workbuddy', sessionId: created.runtimeSessionId, cwd },
        runtime,
        {
          requestTimeoutMs: 20_000,
          env: { ...process.env, CODEBUDDY_REMOTE_CONFIG_DISABLED: '1' }
        },
        () => undefined
      )
      const cold = await bridge.resume()
      expect(cold.runtimeSessionId).toBe(created.runtimeSessionId)
      expect(
        bridge.controls.read().options.every((option) => option.valueSource === 'reported')
      ).toBe(true)
      expect(bridge.requests.mock.calls.map(([method]) => method)).toEqual([
        'initialize',
        'session/load'
      ])
      await bridge.close()
      bridge = null
      const adapterOptions = {
        resolveRuntime: async () => runtime,
        requestTimeoutMs: 20_000,
        env: { ...process.env, CODEBUDDY_REMOTE_CONFIG_DISABLED: '1' }
      }
      const binding = { agent: 'workbuddy', sessionId: created.runtimeSessionId, cwd }
      adapter = new WorkBuddyAcpSessionAdapter(adapterOptions)
      expect((await adapter.resume(binding)).runtimeSessionId).toBe(created.runtimeSessionId)
      for (const value of [true, false]) {
        expect(
          (await adapter.setSessionControl(binding, 'multitask', value)).options.find(
            (option) => option.id === 'multitask'
          )?.kind
        ).toEqual({ type: 'boolean', currentValue: value })
      }
      await adapter.close()
      adapter = new WorkBuddyAcpSessionAdapter(adapterOptions)
      expect((await adapter.resume(binding)).runtimeSessionId).toBe(created.runtimeSessionId)
      expect(
        (await adapter.getSessionControls(binding)).options.find(
          (option) => option.id === 'multitask'
        )?.kind
      ).toEqual({ type: 'boolean', currentValue: false })
      await adapter.close()
      adapter = null
    } finally {
      // Preserve the isolated home if the original process cannot be proved exited.
      await bridge?.close()
      await adapter?.close()
      await rm(home, { recursive: true, force: true })
    }
  }, 60_000)
})
