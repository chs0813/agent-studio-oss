import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { expect, test } from './helpers/orca-app'
import { RoomV2Repository } from '../../src/main/room-v2/room-v2-repository'
import { currentRoomEventDeliveries } from '../../src/main/room-v2/room-v2-current-deliveries'
import { verifyPrivateQuotaRecovery } from './helpers/studio-ops-private-quota'
import { verifyPrivateCompact } from './helpers/studio-ops-compact'

const fixtureDir = mkdtempSync(join(tmpdir(), 'studio-quota-host-'))
const hostScript = join(fixtureDir, 'host.cjs')
const hostSource = readFileSync(
  join(process.cwd(), 'tests/e2e/fixtures/studio-ops-claude-host.cjs'),
  'utf8'
)
writeFileSync(hostScript, hostSource)
writeFileSync(join(fixtureDir, 'claude'), `#!${process.execPath}\n${hostSource}`)
chmodSync(join(fixtureDir, 'claude'), 0o755)
writeFileSync(join(fixtureDir, 'claude.cmd'), `@"${process.execPath}" "${hostScript}" %*\r\n`)
const hostLog = join(fixtureDir, 'calls.log')
const releaseFile = join(fixtureDir, 'release')
const pathKey = Object.keys(process.env).find((key) => key.toLowerCase() === 'path') ?? 'PATH'
test.use({
  orcaAppExtraEnv: { ORCA_BACKGROUND_LAUNCH: '1' },
  launchEnv: {
    [pathKey]: `${fixtureDir}${delimiter}${process.env[pathKey] ?? ''}`,
    STUDIO_QUOTA_LOG: hostLog,
    STUDIO_QUOTA_RELEASE: releaseFile
  }
})
test.afterAll(() => rmSync(fixtureDir, { recursive: true, force: true }))

test('holds Claude quota, verifies manual recovery and resumes automatically without replay @studio', async ({
  sharedPage: page,
  electronApp,
  testRepoPath
}, testInfo) => {
  test.setTimeout(180_000)
  const userData = await electronApp.evaluate(({ app }) => app.getPath('userData'))
  const nativeHome = await electronApp.evaluate(({ app, net, Notification }) => {
    const originalFetch = net.fetch.bind(net)
    net.fetch = async (input, init) => {
      if (input === 'https://api.anthropic.com/api/oauth/usage') {
        process.env.STUDIO_QUOTA_PROBES = String(Number(process.env.STUDIO_QUOTA_PROBES ?? 0) + 1)
        const utilization = Number(process.env.STUDIO_QUOTA_USED ?? 100)
        return new Response(
          JSON.stringify({ five_hour: { utilization }, seven_day: { utilization } }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' }
          }
        )
      }
      return originalFetch(input, init)
    }
    Notification.prototype.show = function () {
      process.env.STUDIO_QUOTA_NOTIFICATIONS = String(
        Number(process.env.STUDIO_QUOTA_NOTIFICATIONS ?? 0) + 1
      )
    }
    process.env.CLAUDE_CODE_OAUTH_TOKEN = 'studio-quota-fixture-token'
    process.env.CLAUDE_CONFIG_DIR = `${app.getPath('home')}/.claude`
    return process.env.CLAUDE_CONFIG_DIR
  })
  expect(
    await electronApp.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().some((window) => window.isVisible() || window.isFocused())
    )
  ).toBe(false)
  const sourceSessionId = '3d07b02e-e4ae-4f01-a928-0639b93c6a80'
  const sourceDir = join(nativeHome, 'projects', testRepoPath.replace(/[^A-Za-z0-9]/g, '-'))
  mkdirSync(sourceDir, { recursive: true })
  const transcriptPath = join(sourceDir, `${sourceSessionId}.jsonl`)
  writeFileSync(
    transcriptPath,
    `${JSON.stringify({
      type: 'user',
      sessionId: sourceSessionId,
      cwd: testRepoPath,
      uuid: 'fixture-seed',
      timestamp: new Date().toISOString(),
      message: { role: 'user', content: 'Fixture session' }
    })}\n`
  )
  const roomId = await page.evaluate(
    async ({ cwd, sourceSessionId, transcriptPath }) => {
      await window.api.managedAgents.upsert({
        id: 'e2e-studio-quota-claude',
        system: 'claude',
        displayName: 'Quota Test Claude',
        workspaceId: 'global-floating-terminal',
        workspacePath: cwd,
        providerSession: { key: 'session_id', id: sourceSessionId, transcriptPath },
        createdAt: '2026-10-31T00:00:00.000+08:00',
        lastOpenedAt: '2026-10-31T00:00:00.000+08:00',
        tabId: 'e2e-studio-quota-tab'
      })
      await window.__store?.getState().updateSettingsOrThrow({
        studioRuntimeParameters: { quotaRecoveryMode: 'manual', quotaProbeSeconds: 15 }
      })
      const result = await window.api.roomV2.createRoom({
        title: 'Studio Quota Check',
        defaultPolicy: 'mention_only',
        memberAgentIds: ['e2e-studio-quota-claude'],
        idempotencyKey: 'studio-quota-room'
      })
      window.__store?.getState().openProjectExtension('rooms')
      return result.room.id
    },
    { cwd: testRepoPath, sourceSessionId, transcriptPath }
  )
  const repository = new RoomV2Repository(join(userData, 'room-v2.sqlite'))
  const latestDelivery = (eventId: string) =>
    currentRoomEventDeliveries(repository.listDeliveries(eventId))[0]
  const cdp = await page.context().newCDPSession(page)
  const capture = async (name: string) => {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
    const path = testInfo.outputPath(`${name}.png`)
    writeFileSync(path, Buffer.from(data, 'base64'))
    await testInfo.attach(name, { path, contentType: 'image/png' })
  }
  const deliver = (marker: string) =>
    page.evaluate(
      async ({ roomId, marker }) => {
        const event = await window.api.roomV2.appendMessage({
          roomId,
          targetAgentIds: ['e2e-studio-quota-claude'],
          body: marker,
          idempotencyKey: marker
        })
        await window.api.roomV2.deliverMessage(event, 'e2e-studio-quota-claude')
        return event.id
      },
      { roomId, marker }
    )
  const calls = () =>
    readFileSync(hostLog, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
  try {
    const eventId = await deliver('STUDIO_QUOTA_MANUAL')
    await expect.poll(() => latestDelivery(eventId)?.status).toBe('held')
    expect(latestDelivery(eventId)?.reason).toBe('quota_exhausted')
    expect(latestDelivery(eventId)?.quotaResetAt).toMatch(/T23:59:00\.000Z$/)
    expect(calls()).toHaveLength(1)
    const options = { cwd: testRepoPath, managedAgentId: 'e2e-studio-quota-claude', transcriptPath }
    await page.evaluate(
      async ({ sourceSessionId, options }) => {
        for (const marker of ['STUDIO_QUOTA_PRIVATE_1', 'STUDIO_QUOTA_PRIVATE_2']) {
          const result = await window.api.nativeChat.send('claude', sourceSessionId, marker, {
            ...options,
            clientRequestId: marker
          })
          if (!result.ok) {
            throw new Error(result.error)
          }
        }
      },
      { sourceSessionId, options }
    )
    const privateQueue = () =>
      page.evaluate(
        ({ sourceSessionId, options }) =>
          window.api.nativeChat.getQueue('claude', sourceSessionId, options),
        { sourceSessionId, options }
      )
    await expect.poll(async () => (await privateQueue()).blockedReason).toBe('quota_exhausted')
    await page.getByRole('button', { name: /^(Refresh Room|刷新 Room)$/ }).click()
    await page.getByRole('button', { name: /^(View actions|查看处理方式)$/ }).click()
    await expect(page.getByText('Quota exhausted', { exact: true }).first()).toBeVisible()
    await capture('quota-held')
    await page.getByRole('button', { name: /^(Review paused messages|查看待恢复消息)$/ }).click()
    await expect(page.getByText(/STUDIO_QUOTA_PRIVATE_1/)).toBeVisible()
    await expect(page.getByText(/STUDIO_QUOTA_PRIVATE_2/)).toBeVisible()
    await capture('quota-preview')
    await page.getByRole('button', { name: /^(Check quota and continue|检查额度并继续)$/ }).click()
    await expect(page.getByRole('alert')).toContainText(/Delivery has not resumed|尚未恢复投递/)
    expect(calls()).toHaveLength(1)
    expect((await privateQueue()).items.every((item) => item.status === 'queued')).toBe(true)
    writeFileSync(releaseFile, 'recover')
    await electronApp.evaluate(() => {
      process.env.STUDIO_QUOTA_USED = '25'
    })
    await page.getByRole('button', { name: /^(Review paused messages|查看待恢复消息)$/ }).click()
    await page.getByRole('button', { name: /^(Check quota and continue|检查额度并继续)$/ }).click()
    await expect.poll(() => latestDelivery(eventId)?.status, { timeout: 30_000 }).toBe('completed')
    await expect
      .poll(async () => (await privateQueue()).items.every((item) => item.status === 'completed'), {
        timeout: 30_000
      })
      .toBe(true)
    expect(
      calls()
        .filter((call) => call.recovered && call.marker.startsWith('STUDIO_QUOTA_PRIVATE'))
        .map((call) => call.marker)
    ).toEqual(['STUDIO_QUOTA_PRIVATE_1', 'STUDIO_QUOTA_PRIVATE_2'])
    const attempts = repository.listDeliveries(eventId)
    expect(attempts).toHaveLength(2)
    expect(attempts[0]?.id).not.toBe(attempts[1]?.id)
    await page.getByRole('button', { name: /^(Refresh Room|刷新 Room)$/ }).click()
    await expect(
      page
        .locator('[data-room-v2-timeline]')
        .getByText('STUDIO_QUOTA_MANUAL_REPLY', { exact: true })
    ).toHaveCount(1)
    await capture('quota-manual-recovered')
    rmSync(releaseFile)
    await electronApp.evaluate(() => {
      process.env.STUDIO_QUOTA_USED = '100'
    })
    const autoId = await deliver('STUDIO_QUOTA_AUTO')
    await expect.poll(() => latestDelivery(autoId)?.status).toBe('held')
    const autoSecondId = await deliver('STUDIO_QUOTA_AUTO_SECOND')
    await expect.poll(() => latestDelivery(autoSecondId)?.status).toBe('held')
    expect(calls().filter((call) => call.marker === 'STUDIO_QUOTA_AUTO_SECOND')).toHaveLength(0)
    writeFileSync(releaseFile, 'recover')
    await electronApp.evaluate(() => {
      process.env.STUDIO_QUOTA_USED = '25'
    })
    await page.evaluate(async () => {
      await window.__store?.getState().updateSettingsOrThrow({
        studioRuntimeParameters: { quotaRecoveryMode: 'automatic', quotaProbeSeconds: 15 }
      })
    })
    // A settings change applies at the next tick; startup may already have scheduled the 60s default.
    await expect.poll(() => latestDelivery(autoId)?.status, { timeout: 75_000 }).toBe('completed')
    await expect
      .poll(() => latestDelivery(autoSecondId)?.status, { timeout: 40_000 })
      .toBe('completed')
    expect(
      calls()
        .filter((call) => call.recovered && call.marker.startsWith('STUDIO_QUOTA_AUTO'))
        .map((call) => call.marker)
    ).toEqual(['STUDIO_QUOTA_AUTO', 'STUDIO_QUOTA_AUTO_SECOND'])
    await page.getByRole('button', { name: /^(Refresh Room|刷新 Room)$/ }).click()
    await expect(
      page.locator('[data-room-v2-timeline]').getByText('STUDIO_QUOTA_AUTO_REPLY', { exact: true })
    ).toHaveCount(1)
    await expect(
      page
        .locator('[data-room-v2-timeline]')
        .getByText('STUDIO_QUOTA_AUTO_SECOND_REPLY', { exact: true })
    ).toHaveCount(1)
    await capture('quota-auto-recovered')
    await verifyPrivateQuotaRecovery({
      page,
      electronApp,
      cwd: testRepoPath,
      sessionId: sourceSessionId,
      transcriptPath,
      releaseFile,
      capture
    })
    expect(
      calls()
        .filter(
          (call) =>
            call.recovered &&
            ['STUDIO_QUOTA_PRIVATE_FIRST', 'STUDIO_QUOTA_PRIVATE_NEXT'].includes(call.marker)
        )
        .map((call) => call.marker)
    ).toEqual(['STUDIO_QUOTA_PRIVATE_FIRST', 'STUDIO_QUOTA_PRIVATE_NEXT'])
    await verifyPrivateCompact({
      page,
      cwd: testRepoPath,
      sessionId: sourceSessionId,
      transcriptPath,
      capture
    })
    expect(calls().filter((call) => call.marker === 'STUDIO_COMPACT')).toHaveLength(1)
    expect(calls().filter((call) => call.marker === 'STUDIO_QUOTA_AFTER_COMPACT')).toHaveLength(1)
  } finally {
    await cdp.detach()
    repository.close()
  }
})
