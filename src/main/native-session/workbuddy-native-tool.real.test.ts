import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createWorkBuddyDesktopAdapter } from './workbuddy-desktop-adapter'
import { resolveInstalledWorkBuddyRuntime } from './workbuddy-installed-runtime'
import { workBuddyCanaryIdentitySchema } from './workbuddy-canary-identity.fixture'
import { spawnNativeSessionProcess, type NativeSessionChildProcess } from './native-session-process'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import { isTextBlock } from '../../shared/native-chat-types'

describe.skipIf(process.platform !== 'darwin' || process.env.ORCA_WORKBUDDY_TOOL_CANARY !== '1')(
  'original WorkBuddy delegated tool execution',
  () => {
    it('executes a read-only Studio tool through the mapped native model and one-time approval', async () => {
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
      if (identity.toolTurnSubmitted) {
        expect(process.env.ORCA_WORKBUDDY_TOOL_CANARY_CONTINUE_AFTER_CANCEL).toBe('1')
        expect(identity.toolTurnAttempts ?? 1).toBe(1)
        const prior: unknown = JSON.parse(
          await readFile('/tmp/studio-workbuddy-native-tool-proof-20261010.json', 'utf8')
        )
        expect(prior).toMatchObject({
          modelTurns: 1,
          toolCalls: 0,
          approvals: 0,
          completed: false,
          settingsRestored: true,
          processesClosed: true
        })
        expect(await readFile('/tmp/studio-workbuddy-native-tool-20261010.log', 'utf8')).toContain(
          'Error: workbuddy_turn_interrupted'
        )
      }
      const marker = 'WORKBUDDY_NATIVE_STUDIO_TOOL_RESULT_20261010'
      const namespaceKey = 'agent-studio-workbuddy-native-canary'
      const originalToolId = `as-room-${createHash('sha256').update(namespaceKey).digest('hex').slice(0, 32)}__studio_canary_ping`
      const binding = { agent: 'workbuddy', sessionId: identity.sessionId, cwd: identity.cwd }
      const events: NativeSessionEvent[] = []
      const children: NativeSessionChildProcess[] = []
      const closed = new Set<NativeSessionChildProcess>()
      let toolCalls = 0
      let approvals = 0
      let modelTurns = 0
      let approvalError: unknown
      let approvalWork = Promise.resolve()
      const tools: NativeSessionToolSet = {
        namespaceKey,
        definitions: [
          {
            name: 'studio_canary_ping',
            description:
              'Read the current integration test marker. This does not access or modify files.',
            inputSchema: { type: 'object', properties: {}, additionalProperties: false }
          }
        ],
        execute: async (request) => {
          expect(request.binding.sessionId).toBe(identity.sessionId)
          expect(request.binding.agent).toBe('workbuddy')
          expect(request.tool).toBe('studio_canary_ping')
          expect(request.isCurrent()).toBe(true)
          z.object({}).strict().parse(request.arguments)
          expect(toolCalls).toBe(0)
          toolCalls++
          return { success: true, text: marker }
        }
      }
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
      adapter.onEvent((event) => {
        events.push(event)
        if (event.awaitingApproval) {
          approvalWork = approvalWork
            .then(async () => {
              for (const approval of (await adapter.getSessionControls(binding)).approvals) {
                if (
                  !(
                    approval.title.includes('studio_canary_ping') ||
                    (approval.title === 'DelegateTool' &&
                      approval.detail?.includes(JSON.stringify(originalToolId)))
                  ) ||
                  !approval.options.some((option) => option.id === 'allow')
                ) {
                  throw new Error('native_canary_tool_once_approval_not_identified')
                }
                // Original SDK reports optionId=allow as kind=allow_once; never allow_always.
                await adapter.respondSessionApproval(binding, approval.id, 'allow')
                approvals++
              }
            })
            .catch(async (error: unknown) => {
              approvalError = error
              await adapter.abort(binding)
            })
        }
      })
      const restore: { id: string; value: string }[] = []
      let settingsRestored = false
      let replyVerified = false
      try {
        await adapter.resume(binding, tools)
        const options = (await adapter.getSessionControls(binding)).options
        const model = options.find((option) => option.id === 'model')?.kind
        const mode = options.find(
          (option) =>
            option.category === 'mode' &&
            option.kind.type === 'select' &&
            option.kind.choices.some((choice) => choice.value === 'default')
        )
        if (
          model?.type !== 'select' ||
          typeof model.currentValue !== 'string' ||
          mode?.kind.type !== 'select' ||
          typeof mode.kind.currentValue !== 'string'
        ) {
          throw new Error('original_sdk_model_or_ask_mode_snapshot_missing')
        }
        const gateway = model.choices.find((choice) => choice.label === 'Agent Gateway Auto')
        if (!gateway) {
          throw new Error('original_sdk_configured_gateway_not_reported')
        }
        restore.push(
          { id: 'model', value: model.currentValue },
          { id: mode.id, value: mode.kind.currentValue }
        )
        await adapter.setSessionControl(binding, mode.id, 'default')
        await adapter.sendWithReceipt(
          { ...binding, model: gateway.value },
          'Call the studio_canary_ping tool exactly once and reply only with its returned marker. Do not call other tools, access files, or change files.',
          {
            beforeSend: () => {
              identity.toolTurnAttempts =
                (identity.toolTurnAttempts ?? (identity.toolTurnSubmitted ? 1 : 0)) + 1
              identity.toolTurnSubmitted = true
              writeFileSync(identityPath, JSON.stringify(identity), { mode: 0o600 })
              modelTurns++
            }
          }
        )
        await approvalWork
        if (approvalError) {
          throw approvalError
        }
        replyVerified = events.some(
          (event) =>
            event.message?.role === 'assistant' &&
            event.message.blocks
              .filter(isTextBlock)
              .map((block) => block.text)
              .join('')
              .includes(marker)
        )
        expect(toolCalls).toBe(1)
        expect(approvals).toBe(1)
        expect(replyVerified).toBe(true)
        expect(events.findLast((event) => event.lifecycle)?.lifecycle?.state).toBe('completed')
      } finally {
        try {
          await approvalWork
          await adapter.abort(binding)
          for (const option of restore) {
            await adapter.setSessionControl(binding, option.id, option.value)
          }
          const final = (await adapter.getSessionControls(binding)).options
          settingsRestored =
            restore.length === 2 &&
            restore.every(
              (option) =>
                final.find((current) => current.id === option.id)?.kind.currentValue ===
                option.value
            )
        } finally {
          await adapter.close()
          await writeFile(
            '/tmp/studio-workbuddy-native-tool-proof-20261010.json',
            JSON.stringify({
              nativeIdentityDigest: createHash('sha256').update(identity.sessionId).digest('hex'),
              modelTurns,
              toolCalls,
              approvals,
              replyVerified,
              settingsRestored,
              completed: events.some((event) => event.lifecycle?.state === 'completed'),
              terminalFailure: events.some((event) => event.terminalFailure),
              processesClosed: children.every((child) => closed.has(child)),
              createdNativeSessions: 0,
              originalAppDatabaseWritesByStudio: 0
            })
          )
        }
      }
      expect(settingsRestored).toBe(true)
      expect(children.every((child) => closed.has(child))).toBe(true)
    }, 150_000)
  }
)
