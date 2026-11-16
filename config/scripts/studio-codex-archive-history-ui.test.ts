import { z } from 'zod'
import { resolveCodexCommand } from '../../src/main/codex-cli/command'
import { getSpawnArgsForWindows } from '../../src/main/win32-utils'
import { runCodexAppServerSession } from '../../src/main/codex/codex-app-server-session'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { getDefaultPersistedState } from '../../src/shared/constants'
import { launchBackgroundBusinessApp } from './studio-organization-business-lifecycle'
import { closeOwnedRecoveryApp } from './studio-native-recovery-cleanup'
import { dismissAcceptanceOnboarding } from './agent-studio-hidden-cdp-acceptance.mjs'

/** Opt-in scanner fixture or official archive/restore verification; no model turns or new Agents. */
it.skipIf(!process.env.STUDIO_ARCHIVE_UI_OUTPUT)(
  'shows native archive history through the original hidden desktop scanner',
  async () => {
    const directory = process.env.STUDIO_ARCHIVE_UI_OUTPUT
    if (!directory) {
      throw new Error('Archive UI output missing')
    }
    const profile = join(directory, 'profile')
    const codexHome = join(directory, 'codex-home')
    mkdirSync(join(profile, 'profiles/local-default'), { recursive: true })
    mkdirSync(join(codexHome, 'archived_sessions'), { recursive: true })
    // Reuse the documented installed-codex-ui-seed SID in isolated scanner data.
    let sessionId = '01a107f2-b2af-7100-b2e3-00284a17504a'
    const title = 'Archive history UI acceptance'
    const verifyNative = process.env.STUDIO_VERIFY_NATIVE_ARCHIVE === '1'
    const nativeThread = z.object({ thread: z.object({ id: z.string(), path: z.string() }) })
    const command = resolveCodexCommand()
    const { spawnCmd, spawnArgs } = getSpawnArgsForWindows(command, ['app-server'])
    const invocation = {
      command: spawnCmd,
      args: spawnArgs,
      cliPath: command,
      env: { CODEX_HOME: codexHome },
      timeoutMs: 30000
    }
    if (verifyNative) {
      mkdirSync(join(directory, 'archive-workspace'), { recursive: true })
      // A new isolated native conversation, not a new Agent or model turn.
      const created = await runCodexAppServerSession(invocation, async ({ request }) => {
        const created = nativeThread.parse(
          await request('thread/start', {
            cwd: join(directory, 'archive-workspace'),
            persistExtendedHistory: true
          })
        )
        await request('thread/name/set', { threadId: created.thread.id, name: title })
        await request('thread/archive', { threadId: created.thread.id })
        return nativeThread.parse(
          await request('thread/read', { threadId: created.thread.id, includeTurns: false })
        )
      })
      sessionId = created.thread.id
      expect(created.thread.path).toContain('archived_sessions')
    } else {
      writeFileSync(
        join(codexHome, 'archived_sessions', `rollout-${sessionId}.jsonl`),
        [
          JSON.stringify({
            type: 'session_meta',
            payload: { id: sessionId, cwd: join(directory, 'archive-workspace') }
          }),
          JSON.stringify({
            type: 'response_item',
            payload: { type: 'message', role: 'user', content: [{ type: 'text', text: title }] }
          })
        ].join('\n')
      )
      writeFileSync(
        join(codexHome, 'session_index.jsonl'),
        JSON.stringify({ id: sessionId, thread_name: title })
      )
    }
    writeFileSync(
      join(profile, 'profiles/local-default/orca-data.json'),
      JSON.stringify(getDefaultPersistedState(profile))
    )
    writeFileSync(
      join(profile, 'orca-profile-index.json'),
      JSON.stringify({
        schemaVersion: 1,
        activeProfileId: 'local-default',
        profiles: [
          {
            id: 'local-default',
            name: 'Archive UI acceptance',
            kind: 'local',
            avatar: { kind: 'initials', initials: 'A', color: 'neutral' },
            createdAt: Date.now(),
            updatedAt: Date.now(),
            lastOpenedAt: Date.now()
          }
        ]
      })
    )
    const previousHome = process.env.CODEX_HOME
    process.env.CODEX_HOME = codexHome
    const app = await launchBackgroundBusinessApp(profile).finally(() => {
      if (previousHome === undefined) {
        delete process.env.CODEX_HOME
      } else {
        process.env.CODEX_HOME = previousHome
      }
    })
    const receipt: Record<string, unknown> = {
      fixtureOnly: !verifyNative,
      nativeArchiveOperations: verifyNative ? 1 : 0,
      newConversations: verifyNative ? 1 : 0,
      turns: 0,
      newAgents: 0
    }
    try {
      const page = await app.firstWindow()
      page.setDefaultTimeout(30000)
      await page.waitForFunction(() => Boolean(window.api?.aiVault))
      await dismissAcceptanceOnboarding({
        page,
        fail: (message: string) => {
          throw new Error(message)
        }
      })
      const notice = page.getByRole('region', { name: /^(Telemetry notice|遥测通知)$/ })
      if (await notice.isVisible()) {
        await notice.getByRole('button', { name: /^(Opt out|退出)$/ }).click()
      }
      await page
        .getByText(/^(Agent chats|智能体会话|会话)$/)
        .first()
        .click()
      const branch = page.locator('[data-agent-session-system="codex"]')
      if ((await branch.getAttribute('aria-expanded')) !== 'true') {
        await branch.click()
      }
      const scanned = await page.evaluate(() =>
        window.api.aiVault.listSessions({ agents: ['codex'], limit: 1000 })
      )
      const archive = scanned.sessions.find((entry) => entry.sessionId === sessionId)
      expect(archive).toMatchObject({ providerArchived: true, codexHome, title })
      const row = page.locator('[data-agent-instance]').filter({ hasText: 'archive-workspace' })
      expect(await row.count()).toBe(0)
      await page.getByRole('button', { name: /^(Show archived|显示归档和隐藏会话)$/ }).click()
      await row.waitFor()
      await row.locator('..').locator('[data-agent-history-picker]').click()
      const history = page.locator('[data-agent-session-history-dialog]')
      await history.waitFor()
      const conversation = history.locator(`[data-agent-history-session="${sessionId}"]`)
      await conversation.waitFor()
      expect(await conversation.getAttribute('title')).toBe(title)
      await history.getByText(/^(Archived in original system|原系统已归档)$/).waitFor()
      expect(
        await history
          .locator('[data-agent-history-session]')
          .getAttribute('data-agent-history-session')
      ).toBe(sessionId)
      await page.screenshot({
        path: join(directory, 'native-archive-history.png'),
        animations: 'disabled'
      })
      if (verifyNative) {
        const operation = history.locator(`[data-native-archive-session="${sessionId}"]`)
        await operation.click()
        await history
          .getByRole('button', { name: /^(Archive in original system|归档到原系统)$/ })
          .waitFor()
        const restored = await runCodexAppServerSession(invocation, ({ request }) =>
          request('thread/read', { threadId: sessionId, includeTurns: false })
        )
        const active = nativeThread.parse(restored).thread
        expect(active.id).toBe(sessionId)
        expect(active.path).toContain('/sessions/')
        expect(active.path).not.toContain('archived_sessions')
        await page.screenshot({
          path: join(directory, 'native-restored-history.png'),
          animations: 'disabled'
        })
        await operation.click()
        await history.getByText(/^(Archived in original system|原系统已归档)$/).waitFor()
        const archived = nativeThread.parse(
          await runCodexAppServerSession(invocation, ({ request }) =>
            request('thread/read', { threadId: sessionId, includeTurns: false })
          )
        ).thread
        expect(archived.id).toBe(sessionId)
        expect(archived.path).toContain('archived_sessions')
        receipt.nativeArchiveOperations = 3
        receipt.nativeReadback = { active, archived }
        await page.screenshot({
          path: join(directory, 'native-archive-history.png'),
          animations: 'disabled'
        })
      }
      receipt.archive = {
        sessionId: archive?.sessionId,
        providerArchived: archive?.providerArchived,
        codexHome: archive?.codexHome
      }
      receipt.hiddenWindows = await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().every((window) => !window.isVisible())
      )
      expect(receipt.hiddenWindows).toBe(true)
    } finally {
      receipt.cleanup = await closeOwnedRecoveryApp(app)
      writeFileSync(join(directory, 'receipt.json'), JSON.stringify(receipt, null, 2))
      expect(receipt.cleanup).toMatchObject({ exitCode: 0, forced: false, launchPipeClosed: true })
    }
  },
  120000
)
