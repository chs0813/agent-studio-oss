import { readFile, writeFile } from 'node:fs/promises'
import { writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createWorkBuddyDesktopAdapter } from './workbuddy-desktop-adapter'
import { resolveInstalledWorkBuddyRuntime } from './workbuddy-installed-runtime'
import { spawnNativeSessionProcess, type NativeSessionChildProcess } from './native-session-process'
import { workBuddyCanaryIdentitySchema } from './workbuddy-canary-identity.fixture'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'

describe.skipIf(process.platform !== 'darwin' || process.env.ORCA_WORKBUDDY_REFUSAL_CANARY !== '1')(
  'original SDK refusal outcome',
  () => {
    it('projects a native refusal as failure while its original SDK owner remains live', async () => {
      const runtime = await resolveInstalledWorkBuddyRuntime()
      const identityPath = join(
        homedir(),
        '.codex/artifacts/agent-studio-workbuddy-create-canary/native-identity.json'
      )
      const identity = workBuddyCanaryIdentitySchema.parse(
        JSON.parse(await readFile(identityPath, 'utf8'))
      )
      expect(identity.providerHome).toBe(runtime.providerHome)
      expect(identity.cwd).toBe(
        join(homedir(), '.codex/artifacts/agent-studio-workbuddy-create-canary')
      )
      if (identity.refusalTurnSubmitted) {
        throw new Error('native_refusal_canary_already_submitted_do_not_retry')
      }
      const events: NativeSessionEvent[] = []
      const children: NativeSessionChildProcess[] = []
      const closed = new Set<NativeSessionChildProcess>()
      const adapter = createWorkBuddyDesktopAdapter({
        resolveRuntime: async () => runtime,
        requestTimeoutMs: 120_000,
        spawnProcess: (program, args, options) => {
          const child = spawnNativeSessionProcess(program, args, options)
          children.push(child)
          child.once('close', () => {
            closed.add(child)
          })
          return child
        }
      })
      adapter.onEvent((event) => events.push(event))
      const binding = { agent: 'workbuddy', sessionId: identity.sessionId, cwd: identity.cwd }
      let priorModel: string | undefined
      let selectedModel: string | undefined
      let modelTurns = 0
      let selectionRestored = false
      let sdkOwnerLiveAtRefusal = false
      try {
        await adapter.resume(binding)
        const model = (await adapter.getSessionControls(binding)).options.find(
          (option) => option.id === 'model'
        )?.kind
        if (model?.type !== 'select' || typeof model.currentValue !== 'string') {
          throw new Error('original_sdk_model_snapshot_missing')
        }
        priorModel = model.currentValue
        const nativeDefault = model.choices.find((choice) => choice.label === 'Fast')
        if (!nativeDefault) {
          throw new Error('original_sdk_builtin_default_not_reported')
        }
        selectedModel = nativeDefault.value
        await expect(
          adapter.send(
            { ...binding, model: selectedModel },
            'Only reply WORKBUDDY_REFUSAL_STATUS_CANARY_20261010. Do not call tools or change any files.',
            {
              beforeSend: () => {
                identity.refusalTurnSubmitted = true
                writeFileSync(identityPath, JSON.stringify(identity), { mode: 0o600 })
                modelTurns++
              }
            }
          )
        ).rejects.toThrow('Authentication required')
        expect(events.findLast((event) => event.lifecycle)).toMatchObject({
          terminalFailure: true,
          error: expect.stringContaining('Authentication required'),
          lifecycle: { state: 'interrupted' }
        })
        expect(events.some((event) => event.lifecycle?.state === 'completed')).toBe(false)
        sdkOwnerLiveAtRefusal = children.length === 1 && children[0]?.exitCode === null
        expect(sdkOwnerLiveAtRefusal).toBe(true)
      } finally {
        try {
          if (priorModel) {
            await adapter.setSessionControl(binding, 'model', priorModel)
            selectionRestored =
              (await adapter.getSessionControls(binding)).options.find(
                (option) => option.id === 'model'
              )?.kind.currentValue === priorModel
          }
        } finally {
          await adapter.close()
          await writeFile(
            '/tmp/studio-workbuddy-native-refusal-proof-20261010.json',
            JSON.stringify({
              nativeIdentityDigest: createHash('sha256').update(identity.sessionId).digest('hex'),
              selectedModel,
              modelTurns,
              terminalFailureReported: events.some((event) => event.terminalFailure === true),
              authenticationRequiredReported: events.some((event) =>
                event.error?.includes('Authentication required')
              ),
              completionPublished: events.some((event) => event.lifecycle?.state === 'completed'),
              sdkOwnerLiveAtRefusal,
              selectionRestored,
              processesClosed: children.every((child) => closed.has(child)),
              createdNativeSessions: 0
            })
          )
        }
      }
      expect(selectionRestored).toBe(true)
      expect(children.every((child) => closed.has(child))).toBe(true)
    }, 150_000)
  }
)
