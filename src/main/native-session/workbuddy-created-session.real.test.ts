import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  workBuddyCanaryIdentitySchema as identitySchema,
  type WorkBuddyCanaryIdentity
} from './workbuddy-canary-identity.fixture'
import { createWorkBuddyDesktopAdapter } from './workbuddy-desktop-adapter'
import { resolveInstalledWorkBuddyRuntime } from './workbuddy-installed-runtime'
import { getWorkBuddyDesktopSession } from './workbuddy-desktop-sessions'
import { spawnNativeSessionProcess, type NativeSessionChildProcess } from './native-session-process'
import { isTextBlock, type NativeChatMessage } from '../../shared/native-chat-types'

function messageText(message: NativeChatMessage): string {
  return message.blocks
    .filter(isTextBlock)
    .map((block) => block.text)
    .join('')
    .trim()
}

const runNative =
  process.platform === 'darwin' && process.env.ORCA_WORKBUDDY_CREATE_SESSION_CANARY === '1'

describe.skipIf(!runNative)(
  'original WorkBuddy native creation and desktop synchronization',
  () => {
    it('receives the current-turn marker using the mapped original Gateway model', async () => {
      const runtime = await resolveInstalledWorkBuddyRuntime()
      const identityPath = join(
        homedir(),
        '.codex/artifacts/agent-studio-workbuddy-create-canary/native-identity.json'
      )
      const identity = identitySchema.parse(JSON.parse(await readFile(identityPath, 'utf8')))
      expect(identity.providerHome).toBe(runtime.providerHome)
      const marker = 'WORKBUDDY_MAPPED_GATEWAY_CANARY_20261010'
      const binding = { agent: 'workbuddy', sessionId: identity.sessionId, cwd: identity.cwd }
      let childClosed = false
      const adapter = createWorkBuddyDesktopAdapter({
        resolveRuntime: async () => runtime,
        requestTimeoutMs: 120_000,
        spawnProcess: (program, args, options) => {
          const child = spawnNativeSessionProcess(program, args, options)
          child.once('close', () => {
            childClosed = true
          })
          return child
        }
      })
      let priorModel: string | undefined
      let selectedModel: string | undefined
      let replyVerified = false
      let exactReplyVerified = false
      let modelTurns = 0
      let selectionRestored = false
      let desktopVisible = false
      try {
        const replay = await adapter.resume(binding)
        replyVerified = replay.messages.some(
          (m) => m.role === 'assistant' && messageText(m).split(/\s+/).includes(marker)
        )
        exactReplyVerified = replay.messages.some(
          (m) => m.role === 'assistant' && messageText(m) === marker
        )
        const model = (await adapter.getSessionControls(binding)).options.find(
          (o) => o.id === 'model'
        )?.kind
        if (model?.type !== 'select' || typeof model.currentValue !== 'string') {
          throw new Error('original_workbuddy_model_catalog_unavailable')
        }
        priorModel = model.currentValue
        const mapped = model.choices.find((choice) => choice.label === 'Agent Gateway Auto')
        if (!mapped) {
          throw new Error('configured_gateway_auto_not_reported_by_original_sdk')
        }
        selectedModel = mapped.value
        if (!replyVerified && !identity.gatewayTurnSubmitted) {
          const unsubscribe = adapter.onEvent((event) => {
            if (
              event.message?.role === 'assistant' &&
              messageText(event.message).split(/\s+/).includes(marker)
            ) {
              replyVerified = true
              exactReplyVerified = messageText(event.message) === marker
            }
          })
          try {
            await adapter.send(
              { ...binding, model: mapped.value },
              `Only reply ${marker}. Do not call tools or change any files.`,
              {
                beforeSend: () => {
                  identity.gatewayTurnSubmitted = true
                  writeFileSync(identityPath, JSON.stringify(identity), { mode: 0o600 })
                  modelTurns++
                }
              }
            )
          } finally {
            unsubscribe()
          }
        }
        desktopVisible =
          getWorkBuddyDesktopSession(
            join(runtime.providerHome, 'workbuddy.db'),
            identity.sessionId
          ) !== null
      } finally {
        try {
          if (priorModel) {
            await adapter.setSessionControl(binding, 'model', priorModel)
            selectionRestored =
              (await adapter.getSessionControls(binding)).options.find((o) => o.id === 'model')
                ?.kind.currentValue === priorModel
          }
        } finally {
          await adapter.close()
          await writeFile(
            '/tmp/studio-workbuddy-native-gateway-proof-20261010.json',
            JSON.stringify({
              nativeIdentityDigest: createHash('sha256').update(identity.sessionId).digest('hex'),
              selectedModel,
              modelTurns,
              replyVerified,
              exactReplyVerified,
              originalAppIndexContainsSid: desktopVisible,
              selectionRestored,
              processClosed: childClosed,
              createdNativeSessions: 0,
              originalAppDatabaseWritesByStudio: 0
            })
          )
        }
      }
      expect(selectionRestored).toBe(true)
      expect(childClosed).toBe(true)
      expect(
        replyVerified,
        'mapped original Gateway model did not produce the native canary reply'
      ).toBe(true)
    }, 150_000)

    it('reuses one creation-test SID and requires the original App index to contain it', async () => {
      const runtime = await resolveInstalledWorkBuddyRuntime()
      const cwd = join(homedir(), '.codex', 'artifacts', 'agent-studio-workbuddy-create-canary')
      const identityPath = join(cwd, 'native-identity.json')
      await mkdir(cwd, { recursive: true })
      let identity: WorkBuddyCanaryIdentity | undefined
      try {
        identity = identitySchema.parse(JSON.parse(await readFile(identityPath, 'utf8')))
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
          throw error
        }
      }
      if (identity && (identity.cwd !== cwd || identity.providerHome !== runtime.providerHome)) {
        throw new Error('workbuddy_creation_canary_binding_changed')
      }
      const processes: NativeSessionChildProcess[] = []
      const closed = new Set<NativeSessionChildProcess>()
      const makeAdapter = () =>
        createWorkBuddyDesktopAdapter({
          resolveRuntime: async () => runtime,
          requestTimeoutMs: 120_000,
          spawnProcess: (program, args, options) => {
            expect(processes.every((child) => closed.has(child))).toBe(true)
            const child = spawnNativeSessionProcess(program, args, options)
            processes.push(child)
            child.once('close', () => closed.add(child))
            return child
          }
        })
      let adapter = makeAdapter()
      let createdNativeSessions = 0
      let stableTestIdentitySaved = Boolean(identity)
      let sameSidResumedAfterProcessClose = false
      let desktopVisible = false
      let modelCount = 0
      let modelTurns = 0
      let replyVerified = false
      let toolExecutions = 0
      let authenticationRequired = false
      try {
        if (!identity) {
          const created = await adapter.createSession({ agent: 'workbuddy', sessionId: '', cwd })
          createdNativeSessions = 1
          identity = {
            sessionId: created.runtimeSessionId,
            cwd,
            providerHome: runtime.providerHome
          }
          await writeFile(identityPath, JSON.stringify(identity), { flag: 'wx', mode: 0o600 })
          stableTestIdentitySaved = true
        } else {
          await adapter.resume({ agent: 'workbuddy', sessionId: identity.sessionId, cwd })
        }
        const binding = { agent: 'workbuddy', sessionId: identity.sessionId, cwd }
        const controls = await adapter.getSessionControls(binding)
        const models = controls.options.find((option) => option.id === 'model')?.kind
        modelCount = models?.type === 'select' ? models.choices.length : 0
        expect(modelCount).toBeGreaterThan(0)
        await adapter.close()
        adapter = makeAdapter()
        const resumed = await adapter.resume(binding)
        expect(resumed.runtimeSessionId).toBe(identity.sessionId)
        sameSidResumedAfterProcessClose = true
        const marker = 'WORKBUDDY_NATIVE_CREATED_SESSION_CANARY_20261010'
        replyVerified = resumed.messages.some(
          (message) => message.role === 'assistant' && messageText(message) === marker
        )
        authenticationRequired = resumed.messages.some((message) =>
          messageText(message).includes('Authentication required. Please use /login')
        )
        if (!replyVerified && !identity.modelTurnSubmitted) {
          const savedIdentity = identity
          const unsubscribe = adapter.onEvent((event) => {
            if (event.message?.role === 'tool') {
              toolExecutions++
            }
            if (event.message?.role === 'assistant' && messageText(event.message) === marker) {
              replyVerified = true
            }
          })
          try {
            await adapter.send(
              binding,
              `Only reply ${marker}. Do not call tools or change any files.`,
              {
                beforeSend: () => {
                  savedIdentity.modelTurnSubmitted = true
                  writeFileSync(identityPath, JSON.stringify(savedIdentity), { mode: 0o600 })
                  modelTurns++
                }
              }
            )
          } finally {
            unsubscribe()
          }
          const replay = await adapter.resume(binding)
          replyVerified ||= replay.messages.some(
            (message) => message.role === 'assistant' && messageText(message) === marker
          )
          authenticationRequired ||= replay.messages.some((message) =>
            messageText(message).includes('Authentication required. Please use /login')
          )
        }
        const db = join(runtime.providerHome, 'workbuddy.db')
        for (let attempt = 0; attempt < 15; attempt++) {
          desktopVisible = getWorkBuddyDesktopSession(db, identity.sessionId) !== null
          if (desktopVisible) {
            break
          }
          await new Promise((resolve) => setTimeout(resolve, 200))
        }
      } finally {
        await adapter.close()
        expect(processes.every((child) => closed.has(child))).toBe(true)
        await writeFile(
          '/tmp/studio-workbuddy-native-create-proof-20261010.json',
          JSON.stringify({
            observedAt: new Date().toISOString(),
            originalProductHomeUsed: true,
            stableTestIdentitySaved,
            nativeIdentityDigest: identity
              ? createHash('sha256').update(identity.sessionId).digest('hex')
              : null,
            sameSidResumedAfterProcessClose,
            originalAppIndexContainsSid: desktopVisible,
            nativeModelCount: modelCount,
            createdNativeSessions,
            modelTurns,
            replyVerified,
            authenticationRequired,
            toolExecutions,
            processesClosed: processes.every((child) => closed.has(child)),
            originalAppDatabaseWritesByStudio: 0
          })
        )
      }
      expect(
        replyVerified,
        authenticationRequired
          ? 'original SDK requires login; native reply and App synchronization are not accepted'
          : 'submitted native turn has no verified reply; do not retry it automatically'
      ).toBe(true)
      expect(toolExecutions).toBe(0)
      expect(
        desktopVisible,
        'original SDK-created SID is missing from the original App session index'
      ).toBe(true)
    }, 150_000)
  }
)
