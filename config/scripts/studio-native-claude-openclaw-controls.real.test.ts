import { DatabaseSync } from 'node:sqlite'
import { existsSync, globSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { expect, it } from 'vitest'
import { z } from 'zod'
import {
  verifyManagedAgentRename,
  verifyPersistedManagedRename,
  verifyReloadedManagedNames
} from './native-agent-rename-ui-acceptance'
import { getDefaultPersistedState, FLOATING_TERMINAL_WORKTREE_ID } from '../../src/shared/constants'
import type { ManagedAgentInstance } from '../../src/shared/managed-agent-types'
import { launchBackgroundBusinessApp } from './studio-organization-business-lifecycle'
import { closeOwnedRecoveryApp } from './studio-native-recovery-cleanup'
import { dismissAcceptanceOnboarding } from './agent-studio-hidden-cdp-acceptance.mjs'
import { inspectNativeModelControls } from './native-session-model-controls-ui-acceptance.mjs'

const CLAUDE_AGENT_ID = 'managed-agent-8530161f-a84f-4a00-b57a-d3760c75473d'
const CLAUDE_SESSION_ID = '1cfa7509-b2d8-4a6e-abfe-eb0927b82b39'
const OPENCLAW_AGENT_ID = 'managed-agent-454ecac2-97b1-4d1b-aa29-429ebf2a4b19'
const OPENCLAW_SESSION_ID = `agent:main:studio-${OPENCLAW_AGENT_ID}`

const OpenClawStatus = z.object({
  configPath: z.string(),
  agentDir: z.string(),
  defaultModel: z.string(),
  resolvedDefault: z.string(),
  fallbacks: z.array(z.string()),
  allowed: z.array(z.string())
})

const OpenClawSessionList = z.object({
  defaults: z.object({ model: z.string(), modelProvider: z.string() }),
  sessions: z.array(
    z.object({
      key: z.string(),
      model: z.string().nullable(),
      modelProvider: z.string().nullable(),
      modelOverrideSource: z.string().nullable()
    })
  )
})

function readOpenClawStatus() {
  const openClaw = '/opt/homebrew/bin/openclaw'
  const node = '/opt/homebrew/opt/node@24/bin/node'
  const env = { ...process.env }
  delete env.VITEST
  delete env.VITEST_WORKER_ID
  const result = spawnSync(node, [openClaw, 'models', 'status', '--json'], {
    cwd: process.cwd(),
    encoding: 'utf8',
    env,
    timeout: 30_000
  })
  if (result.status !== 0 || !result.stdout.trim()) {
    throw new Error(
      `openclaw_model_status_failed:${result.status}:${result.error?.message ?? ''}:${result.stderr.trim()}`
    )
  }
  return OpenClawStatus.parse(JSON.parse(result.stdout))
}

function readOpenClawSessionModel() {
  const openClaw = '/opt/homebrew/bin/openclaw'
  const node = '/opt/homebrew/opt/node@24/bin/node'
  const env = { ...process.env }
  delete env.VITEST
  delete env.VITEST_WORKER_ID
  const result = spawnSync(
    node,
    [openClaw, 'gateway', 'call', 'sessions.list', '--params', '{"limit":200}', '--json'],
    { cwd: process.cwd(), encoding: 'utf8', env, timeout: 30_000 }
  )
  if (result.status !== 0 || !result.stdout.trim()) {
    throw new Error(
      `openclaw_session_list_failed:${result.status}:${result.error?.message ?? ''}:${result.stderr.trim()}`
    )
  }
  const list = OpenClawSessionList.parse(JSON.parse(result.stdout))
  const session = list.sessions.find(({ key }) => key === OPENCLAW_SESSION_ID)
  return { defaults: list.defaults, session: session ?? null }
}

function readOpenClawReplayRows() {
  const databasePath = join(homedir(), '.openclaw', 'state', 'openclaw.sqlite')
  const database = new DatabaseSync(databasePath, { readOnly: true })
  try {
    return database
      .prepare(
        `SELECT session_id, session_key, cwd, complete, next_seq, estimated_bytes
           FROM acp_replay_sessions
          WHERE session_key = ?
          ORDER BY updated_at DESC, session_id`
      )
      .all(OPENCLAW_SESSION_ID)
  } finally {
    database.close()
  }
}

function originalAgents(): ManagedAgentInstance[] {
  const createdAt = '2026-10-05T00:00:00.000Z'
  return [
    {
      id: CLAUDE_AGENT_ID,
      system: 'claude',
      displayName: 'Original Claude verification Agent',
      workspaceId: FLOATING_TERMINAL_WORKTREE_ID,
      workspacePath: null,
      createdAt,
      lastOpenedAt: null,
      tabId: null,
      providerSession: { key: 'session_id', id: CLAUDE_SESSION_ID }
    },
    {
      id: OPENCLAW_AGENT_ID,
      system: 'openclaw',
      displayName: 'Original OpenClaw verification Agent',
      workspaceId: FLOATING_TERMINAL_WORKTREE_ID,
      workspacePath: null,
      createdAt,
      lastOpenedAt: null,
      tabId: null,
      openClawAgentId: 'main',
      providerSession: { key: 'session_id', id: OPENCLAW_SESSION_ID }
    }
  ]
}

/** Read-only: model-list controls and existing durable state only; no provider turn is submitted. */
it.skipIf(process.env.ORCA_REAL_CLAUDE_OPENCLAW_CONTROLS !== '1')(
  'reads the original Claude and OpenClaw model/control authorities in the background app',
  async () => {
    const directory = z.string().min(1).parse(process.env.STUDIO_CLAUDE_OPENCLAW_OUTPUT)
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const agents = originalAgents()
    const profile = join(directory, 'profile')
    mkdirSync(join(profile, 'profiles/local-default'), { recursive: true, mode: 0o700 })
    // Restored floating agents resolve their startup cwd under the isolated profile.
    // Keep that fallback real so child spawn failures cannot masquerade as provider faults.
    mkdirSync(join(profile, 'orca', 'workspaces'), { recursive: true, mode: 0o700 })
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
            name: 'Original Claude OpenClaw controls',
            kind: 'local',
            avatar: { kind: 'initials', initials: 'C', color: 'neutral' },
            createdAt: Date.now(),
            updatedAt: Date.now(),
            lastOpenedAt: Date.now()
          }
        ]
      })
    )

    const claudeOwnerMatches = globSync(
      join(homedir(), '.claude', 'projects', '**', `${CLAUDE_SESSION_ID}.jsonl`)
    )
    const openClawRows = readOpenClawReplayRows()
    const openClawExactReplay = openClawRows.find((row) => row.session_id === OPENCLAW_SESSION_ID)
    const openClawStatus = readOpenClawStatus()
    const openClawSessionModel = readOpenClawSessionModel()
    const receipt: {
      status: string
      nativeTurnsSent: number
      preflight: unknown
      observations: unknown[]
      cleanup?: Awaited<ReturnType<typeof closeOwnedRecoveryApp>>
      error?: string
    } = {
      status: 'running',
      nativeTurnsSent: 0,
      preflight: {
        claudeSessionId: CLAUDE_SESSION_ID,
        claudeOwnerMatches,
        claudeOwnerAvailable: claudeOwnerMatches.length > 0,
        openClawSessionKey: OPENCLAW_SESSION_ID,
        openClawReplayRows: openClawRows,
        openClawExactReplay,
        openClawOriginalCwdAvailable:
          typeof openClawExactReplay?.cwd === 'string' && existsSync(openClawExactReplay.cwd),
        openClawModelStatus: openClawStatus,
        openClawSessionModel
      },
      observations: []
    }
    const save = () =>
      writeFileSync(join(directory, 'receipt.json'), JSON.stringify(receipt, null, 2))
    save()

    expect(claudeOwnerMatches).toEqual([])
    expect(openClawRows.length).toBeGreaterThan(0)
    expect(openClawStatus.defaultModel).toBe('agentgateway/agent-gateway-auto')
    expect(openClawStatus.resolvedDefault).toBe(openClawStatus.defaultModel)
    expect(openClawSessionModel.session).toMatchObject({
      key: OPENCLAW_SESSION_ID,
      modelOverrideSource: null
    })
    expect(
      `${openClawSessionModel.session?.modelProvider}/${openClawSessionModel.session?.model}`
    ).toBe(openClawStatus.resolvedDefault)

    let app
    let failure: unknown
    const renamedInstances: ManagedAgentInstance[] = []
    try {
      app = await launchBackgroundBusinessApp(profile)
      const page = await app.firstWindow()
      page.setDefaultTimeout(30_000)
      await page.waitForFunction(() => Boolean(window.api?.nativeChat && window.api?.git))
      await dismissAcceptanceOnboarding({
        page,
        fail: (message: string) => {
          throw new Error(message)
        }
      })
      const notice = page.getByRole('region', { name: /^(Telemetry notice|遥测通知)$/ })
      if (await notice.isVisible()) {
        await notice.getByRole('button', { name: /^(Opt out|退出)$/ }).click()
        await notice.waitFor({ state: 'hidden' })
      }

      const claudeCatalog = await page.evaluate(() =>
        window.api.git.discoverCommitMessageModels({ agentId: 'claude', worktreePath: '' })
      )
      receipt.observations.push({ claudeCatalog })
      save()
      expect(claudeCatalog).toMatchObject({ success: true, catalogOrigin: 'probe' })
      if (!claudeCatalog.success) {
        throw new Error(claudeCatalog.error)
      }
      expect(claudeCatalog.models.length).toBeGreaterThan(0)
      expect(claudeCatalog.models.some((model) => model.isDefault)).toBe(true)

      const openClawCatalog = await page.evaluate(() =>
        window.api.git.discoverCommitMessageModels({ agentId: 'openclaw', worktreePath: '' })
      )
      receipt.observations.push({ openClawCatalog })
      save()
      expect(openClawCatalog).toMatchObject({ success: true, catalogOrigin: 'probe' })
      if (!openClawCatalog.success) {
        throw new Error(openClawCatalog.error)
      }
      expect(openClawCatalog.models.length).toBeGreaterThan(0)
      expect(
        openClawCatalog.models.some((model) => model.id === openClawStatus.resolvedDefault)
      ).toBe(true)

      const controlsByAgent: Record<string, unknown> = {}
      for (const agent of agents) {
        const binding = {
          agent: agent.system,
          managedAgentId: agent.id,
          sessionId: agent.providerSession!.id
        }
        const controls = await page.evaluate(
          (input) => window.api.nativeChat.getControls(input),
          binding
        )
        controlsByAgent[agent.system] = controls
        receipt.observations.push({ agentId: agent.id, binding, controls })
        save()
      }
      const openClawControls = z
        .object({
          options: z.array(z.object({ id: z.string(), category: z.string().optional() })),
          reportedModel: z
            .object({ id: z.string(), source: z.literal('session-configuration') })
            .optional()
        })
        .parse(controlsByAgent.openclaw)
      expect(openClawControls.options.some((option) => option.id === 'thought_level')).toBe(true)
      expect(openClawControls.options.some((option) => option.id === 'permissionMode')).toBe(true)
      expect(openClawControls.reportedModel).toEqual({
        id: openClawStatus.resolvedDefault,
        source: 'session-configuration'
      })

      await page
        .getByText(/^(Agent chats|智能体会话|会话)$/)
        .first()
        .click()
      for (const agent of agents) {
        const branch = page.locator(`[data-agent-session-system="${agent.system}"]`)
        if ((await branch.getAttribute('aria-expanded')) !== 'true') {
          await branch.click()
        }
        const row = page.locator(`[data-agent-instance="managed:${agent.id}"]`)
        await row.waitFor()
        expect(
          await row.evaluate((node) =>
            node
              .closest('[data-agent-session-system-agents]')
              ?.getAttribute('data-agent-session-system-agents')
          )
        ).toBe(agent.system)
        await row.click()
        const geometry = await page
          .locator('[data-agent-session-pane] [data-slot="scroll-area-viewport"]')
          .first()
          .evaluate((viewport) => ({
            width: viewport.clientWidth,
            contentWidth: viewport.scrollWidth,
            scrollLeft: viewport.scrollLeft
          }))
        expect(geometry.contentWidth).toBeLessThanOrEqual(geometry.width + 1)
        expect(Math.abs(geometry.scrollLeft)).toBeLessThanOrEqual(1)
        receipt.observations.push({ agentSystem: agent.system, geometry })
        expect(
          await page.locator('[data-agent-session-pane] [data-agent-history-session]').count()
        ).toBe(0)
        await page.locator('[data-native-chat-root="true"]:visible').first().waitFor()
        const errorToast = page.locator('[data-terminal-error-toast]:visible')
        if ((await errorToast.count()) > 0) {
          receipt.observations.push({
            agentId: agent.id,
            uiError: (await errorToast.first().textContent())?.trim() ?? ''
          })
          await errorToast.first().locator('button').last().click()
          await errorToast.first().waitFor({ state: 'hidden' })
        }
        const labels = await page
          .locator('[data-native-chat-root="true"]:visible button[aria-label]')
          .evaluateAll((buttons) =>
            buttons
              .filter(
                (button) =>
                  button instanceof HTMLButtonElement &&
                  button.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
              )
              .map((button) => button.getAttribute('aria-label') ?? '')
          )
        receipt.observations.push({ agentId: agent.id, uiButtonLabels: labels })
        if (agent.system === 'claude' || agent.system === 'openclaw') {
          await page.waitForFunction(() =>
            Array.from(
              document.querySelectorAll('[data-native-chat-root="true"] button[aria-label]')
            ).some(
              (button) =>
                button instanceof HTMLButtonElement &&
                button.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
                /model|模型/i.test(button.getAttribute('aria-label') ?? '')
            )
          )
          if (agent.system === 'openclaw') {
            const currentModel = openClawSessionModel.session
              ? `${openClawSessionModel.session.modelProvider}/${openClawSessionModel.session.model}`
              : null
            const currentLabel = openClawCatalog.models.find(
              (model) => model.id === currentModel
            )?.label
            if (!currentLabel) {
              throw new Error('openclaw_current_model_missing_from_catalog')
            }
            await page.waitForFunction(
              (label) =>
                Array.from(
                  document.querySelectorAll('[data-native-chat-root="true"] button[aria-label]')
                ).some(
                  (button) =>
                    button instanceof HTMLButtonElement &&
                    button.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
                    (button.getAttribute('aria-label') ?? '').includes(label)
                ),
              currentLabel
            )
          }
          const modelControls = await inspectNativeModelControls(
            page,
            agent.system,
            join(directory, `${agent.system}.png`),
            { waitForMenuItems: agent.system === 'openclaw' }
          )
          receipt.observations.push(modelControls)
          if (agent.system === 'openclaw') {
            const currentTriggerLabels = await page
              .locator('[data-native-chat-root="true"] button[aria-label]')
              .evaluateAll((buttons) =>
                buttons
                  .filter(
                    (button) =>
                      button instanceof HTMLButtonElement &&
                      button.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
                      /model|模型/i.test(button.getAttribute('aria-label') ?? '')
                  )
                  .map((button) => button.getAttribute('aria-label') ?? '')
              )
            const currentModel = openClawSessionModel.session
              ? `${openClawSessionModel.session.modelProvider}/${openClawSessionModel.session.model}`
              : null
            const currentLabel = openClawCatalog.models.find(
              (model) => model.id === currentModel
            )?.label
            receipt.observations.push({
              agentId: agent.id,
              currentModel,
              currentModelOverrideSource:
                openClawSessionModel.session === null
                  ? 'unknown'
                  : openClawSessionModel.session.modelOverrideSource,
              currentModelLabel: currentLabel ?? null,
              uiMapsActualSameSessionModel:
                currentLabel !== undefined &&
                currentTriggerLabels.some((label) => label.includes(currentLabel)),
              currentTriggerLabels
            })
            if (!currentLabel) {
              throw new Error('openclaw_current_model_missing_from_catalog')
            }
            expect(currentTriggerLabels.some((label) => label.includes(currentLabel))).toBe(true)
          }
          await page.keyboard.press('Escape')
        } else {
          await page.screenshot({
            path: join(directory, `${agent.system}.png`),
            fullPage: true,
            mask: [page.locator('[data-native-chat-scroll]')],
            maskColor: '#f4f4f5'
          })
        }
        if (process.env.STUDIO_VERIFY_AGENT_SYSTEM_TREE === '1' && agent.system === 'openclaw') {
          await page.keyboard.press('Escape')
          const picker = page.locator(`[data-agent-history-picker="managed:${agent.id}"]`)
          await picker.click()
          const dialog = page.locator('[data-agent-session-history-dialog]')
          await dialog.waitFor()
          const original = dialog.locator(`[data-agent-history-session="${OPENCLAW_SESSION_ID}"]`)
          await original.waitFor()
          await original.click()
          await dialog.waitFor({ state: 'hidden' })
          const activeChat = page.locator('[data-native-chat-root="true"]:visible').first()
          await activeChat.waitFor()
          expect(await activeChat.getAttribute('data-native-chat-system')).toBe('openclaw')
          expect(await activeChat.getAttribute('data-native-chat-session-id')).toBe(
            OPENCLAW_SESSION_ID
          )
          receipt.observations.push({
            agentSystemTree: true,
            originalHistorySelected: OPENCLAW_SESSION_ID,
            activeChatSession: await activeChat.getAttribute('data-native-chat-session-id'),
            inlineHistoryRows: 0
          })
        }
        if (process.env.STUDIO_VERIFY_AGENT_RENAME === '1') {
          const renamed = await verifyManagedAgentRename(page, agent)
          renamedInstances.push(renamed.instance)
          receipt.observations.push({ managedAgentRename: renamed })
        }
        await page.screenshot({
          path: join(directory, `${agent.system}-tree.png`),
          fullPage: true,
          mask: [page.locator('[data-native-chat-scroll]')],
          maskColor: '#f4f4f5'
        })
        save()
      }
      expect(
        await app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().every((window) => !window.isVisible())
        )
      ).toBe(true)
      receipt.status = 'passed'
    } catch (error) {
      failure = error
      receipt.status = 'failed'
      receipt.error = error instanceof Error ? error.message : String(error)
    } finally {
      if (app) {
        try {
          receipt.cleanup = await closeOwnedRecoveryApp(app)
        } catch (error) {
          failure ??= error
          receipt.status = 'failed'
          receipt.error ??= error instanceof Error ? error.message : String(error)
        }
        if (receipt.cleanup && (receipt.cleanup.forced || receipt.cleanup.exitCode !== 0)) {
          failure ??= new Error('claude_openclaw_controls_owned_exit_not_clean')
          receipt.status = 'failed'
          receipt.error ??= 'claude_openclaw_controls_owned_exit_not_clean'
        }
      }
      if (!failure) {
        for (const instance of renamedInstances) {
          try {
            receipt.observations.push(verifyPersistedManagedRename(profile, instance))
          } catch (error) {
            failure = error
            receipt.status = 'failed'
            receipt.error = error instanceof Error ? error.message : String(error)
          }
        }
      }
      if (!failure && renamedInstances.length > 0) {
        try {
          receipt.observations.push(await verifyReloadedManagedNames(profile, renamedInstances))
        } catch (error) {
          failure = error
          receipt.status = 'failed'
          receipt.error = error instanceof Error ? error.message : String(error)
        }
      }
      save()
    }
    if (failure) {
      throw failure
    }
  },
  180_000
)
