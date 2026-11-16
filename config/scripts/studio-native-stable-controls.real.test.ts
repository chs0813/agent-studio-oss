import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { getDefaultPersistedState, FLOATING_TERMINAL_WORKTREE_ID } from '../../src/shared/constants'
import { hermesProfileFromTranscriptPath } from '../../src/shared/hermes-profile-identity'
import { launchBackgroundBusinessApp } from './studio-organization-business-lifecycle'
import { closeOwnedRecoveryApp } from './studio-native-recovery-cleanup'
import { dismissAcceptanceOnboarding } from './agent-studio-hidden-cdp-acceptance.mjs'
import { inspectNativeModelControls } from './native-session-model-controls-ui-acceptance.mjs'

const SourceAgent = z
  .object({
    id: z.string(),
    system: z.enum(['claude', 'codex', 'grok', 'hermes', 'openclaw']),
    displayName: z.string(),
    workspaceId: z.string(),
    workspacePath: z.string().nullable(),
    createdAt: z.string(),
    lastOpenedAt: z.string().nullable(),
    tabId: z.string().nullable(),
    providerSession: z.object({
      key: z.enum(['session_id', 'conversation_id']),
      id: z.string().min(1),
      transcriptPath: z.string().optional()
    })
  })
  .passthrough()
const stableIds = [
  'installed-project-owner-ui-seed',
  'installed-hermes-ui-seed',
  'installed-grok-ui-seed'
]

/** Existing terminal test bindings only; never selects an arbitrary user Agent or sends a turn. */
it.skipIf(process.env.ORCA_REAL_STABLE_NATIVE_CONTROLS !== '1')(
  'reads original stable native session controls and their hidden composer surface',
  async () => {
    const source = z.string().min(1).parse(process.env.STUDIO_STABLE_CONTROLS_SOURCE)
    const directory = z.string().min(1).parse(process.env.STUDIO_STABLE_CONTROLS_OUTPUT)
    const accepted = z
      .object({
        status: z.literal('passed'),
        stages: z.array(z.object({ stage: z.string() }))
      })
      .parse(JSON.parse(readFileSync(join(source, 'receipt.json'), 'utf8')))
    expect(accepted.stages.some((entry) => entry.stage === 'owned-app-exit-confirmed')).toBe(true)
    const snapshot = z
      .object({ managedAgentInstances: z.array(SourceAgent) })
      .parse(
        JSON.parse(
          readFileSync(join(source, 'profile/profiles/local-default/orca-data.json'), 'utf8')
        )
      )
    const agents = stableIds.map((id) => {
      const agent = snapshot.managedAgentInstances.find((entry) => entry.id === id)
      if (!agent) {
        throw new Error(`stable_control_binding_missing:${id}`)
      }
      return { ...agent, workspaceId: FLOATING_TERMINAL_WORKTREE_ID, tabId: null }
    })
    const profile = join(directory, 'profile')
    mkdirSync(join(profile, 'profiles/local-default'), { recursive: true, mode: 0o700 })
    const state = getDefaultPersistedState(profile)
    state.managedAgentInstances = agents
    writeFileSync(join(profile, 'profiles/local-default/orca-data.json'), JSON.stringify(state))
    writeFileSync(
      join(profile, 'orca-profile-index.json'),
      JSON.stringify({
        schemaVersion: 1,
        activeProfileId: 'local-default',
        profiles: [
          {
            id: 'local-default',
            name: 'Stable control acceptance',
            kind: 'local',
            avatar: { kind: 'initials', initials: 'S', color: 'neutral' },
            createdAt: Date.now(),
            updatedAt: Date.now(),
            lastOpenedAt: Date.now()
          }
        ]
      })
    )
    const receipt: {
      status: string
      source: string
      nativeTurnsSent: number
      observations: unknown[]
      sessionControlChanges: unknown[]
      cleanup?: Awaited<ReturnType<typeof closeOwnedRecoveryApp>>
      error?: string
    } = {
      status: 'running',
      source,
      nativeTurnsSent: 0,
      observations: [],
      sessionControlChanges: []
    }
    const save = () =>
      writeFileSync(join(directory, 'receipt.json'), JSON.stringify(receipt, null, 2))
    let app
    let failure: unknown
    try {
      app = await launchBackgroundBusinessApp(profile)
      const page = await app.firstWindow()
      page.setDefaultTimeout(15000)
      await page.waitForFunction(() => Boolean(window.api?.nativeChat))
      await dismissAcceptanceOnboarding({
        page,
        fail: (message: string) => {
          throw new Error(message)
        }
      })
      const notice = page.getByRole('region', { name: /^(Telemetry notice|遥测通知)$/ })
      if (await notice.isVisible()) {
        // Only this isolated profile opts out; never auto-consent during acceptance.
        await notice.getByRole('button', { name: /^(Opt out|退出)$/ }).click()
        await notice.waitFor({ state: 'hidden' })
      }
      await page
        .getByText(/^(Agent chats|智能体会话|会话)$/)
        .first()
        .click()
      for (const agent of agents) {
        await page.locator(`[data-agent-session-system="${agent.system}"]`).click()
        const row = page.locator(`[data-agent-instance="managed:${agent.id}"]`)
        await row.waitFor({ timeout: 30000 })
        await row.click()
        await page
          .locator('[data-native-chat-root="true"]:visible')
          .first()
          .waitFor({ timeout: 30000 })
        const binding = {
          agent: agent.system,
          managedAgentId: agent.id,
          sessionId: agent.providerSession.id,
          ...(agent.providerSession.transcriptPath
            ? { transcriptPath: agent.providerSession.transcriptPath }
            : {}),
          ...(agent.system === 'hermes'
            ? {
                agentInstanceId: hermesProfileFromTranscriptPath(
                  agent.providerSession.transcriptPath
                )
              }
            : {}),
          // Grok's real composer leaves cwd absent and resolves it from the durable SID.
          ...(agent.system !== 'grok' && agent.workspacePath ? { cwd: agent.workspacePath } : {})
        }
        const controls = await page.evaluate(async (input) => {
          let timer: ReturnType<typeof setTimeout> | undefined
          try {
            return await Promise.race([
              window.api.nativeChat.getControls(input),
              new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new Error('native_controls_read_deadline')), 35000)
              })
            ])
          } finally {
            clearTimeout(timer)
          }
        }, binding)
        receipt.observations.push({ agentId: agent.id, binding, controls })
        save()
        await page.waitForFunction(
          () =>
            Array.from(
              document.querySelectorAll('[data-native-chat-root="true"] button[aria-label]')
            ).some(
              (element) =>
                element instanceof HTMLButtonElement &&
                element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
                element.getClientRects().length > 0 &&
                !element.disabled &&
                /model|模型/i.test(element.getAttribute('aria-label') ?? '')
            ),
          undefined,
          { timeout: 30000 }
        )
        const ui = await inspectNativeModelControls(
          page,
          agent.system,
          join(directory, `${agent.system}.png`)
        )
        receipt.observations.push(ui)
        await page.keyboard.press('Escape')
        if (agent.system === 'grok' && process.env.STUDIO_STABLE_CONTROLS_GROK_EFFORT === '1') {
          const effort = controls?.options.find((option) => option.id === 'effort')
          if (
            effort?.kind.type !== 'select' ||
            !effort.kind.choices.some((choice) => choice.value === 'low')
          ) {
            throw new Error('original_grok_low_effort_not_available')
          }
          const change = {
            agentId: agent.id,
            binding,
            id: 'effort',
            value: 'low',
            status: 'requested'
          }
          receipt.sessionControlChanges.push(change)
          save()
          const updated = await page.evaluate(
            (input) => window.api.nativeChat.setControl(input, 'effort', 'low'),
            binding
          )
          const readback = await page.evaluate(
            (input) => window.api.nativeChat.getControls(input),
            binding
          )
          for (const snapshot of [updated, readback]) {
            const applied = snapshot?.options.find((option) => option.id === 'effort')
            expect(applied?.kind).toMatchObject({ type: 'select', currentValue: 'low' })
            // CLI dispatch is confirmed, not a native per-turn report or model-execution proof.
            expect(applied?.valueSource).toBe('dispatched')
          }
          change.status = 'dispatched_and_read_back_same_binding'
          receipt.observations.push({
            sessionEffortUpdated: updated,
            sessionEffortReadback: readback
          })
          save()
        }
        expect(
          await app.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows().every((window) => !window.isVisible())
          )
        ).toBe(true)
      }
      receipt.status = 'passed'
    } catch (error) {
      failure = error
      receipt.status = 'failed'
      receipt.error = error instanceof Error ? error.message : String(error)
    } finally {
      if (app) {
        receipt.cleanup = await closeOwnedRecoveryApp(app)
        if (receipt.cleanup.forced || receipt.cleanup.exitCode !== 0) {
          failure ??= new Error('native_controls_owned_exit_not_clean')
          receipt.status = 'failed'
          receipt.error ??= 'native_controls_owned_exit_not_clean'
        }
      }
      save()
    }
    if (failure) {
      throw failure
    }
  },
  300000
)
