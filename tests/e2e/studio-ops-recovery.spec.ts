import { verifyStudioDiscussions } from './helpers/studio-discussion-rounds'
import { verifyStudioRuntimeEvents } from './helpers/studio-runtime-events'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, relative } from 'node:path'
import { expect, test } from './helpers/orca-app'
import { RoomV2Repository } from '../../src/main/room-v2/room-v2-repository'
import { deliveryRecord, wakeRequest } from '../../src/main/room-v2/room-v2-native-delivery-records'
import Database from '../../src/main/sqlite/sync-database'
import { verifyStudioFolderQueue } from './helpers/studio-ops-folder-queue'
import { verifyStudioPendingActions } from './helpers/studio-ops-pending-actions'
import { captureReadonlyUsage } from './helpers/studio-usage-readonly-capture'
import { captureReadonlyDashboard } from './helpers/studio-dashboard-readonly-capture'
import { verifyStudioDirectMessages } from './helpers/studio-direct-messages'

const fixtureDir = mkdtempSync(join(tmpdir(), 'studio-ops-host-'))
const command = join(fixtureDir, 'codex')
const hostScript = join(fixtureDir, 'host.cjs')
const hostSource = readFileSync(
  join(process.cwd(), 'tests/e2e/fixtures/studio-ops-codex-host.cjs'),
  'utf8'
)
writeFileSync(
  join(fixtureDir, 'studio-approval-codex-turn.cjs'),
  readFileSync(join(process.cwd(), 'tests/e2e/fixtures/studio-approval-codex-turn.cjs'))
)
writeFileSync(hostScript, hostSource)
writeFileSync(
  join(fixtureDir, 'studio-discussion-codex-turn.cjs'),
  readFileSync(join(process.cwd(), 'tests/e2e/fixtures/studio-discussion-codex-turn.cjs'))
)
writeFileSync(
  command,
  `#!${process.execPath}\n${readFileSync(join(process.cwd(), 'tests/e2e/fixtures/studio-ops-codex-host.cjs'), 'utf8')}`
)
chmodSync(command, 0o755)
writeFileSync(join(fixtureDir, 'codex.cmd'), `@"${process.execPath}" "${hostScript}" %*\r\n`)
const hostLog = join(fixtureDir, 'calls.log')
const releaseFile = join(fixtureDir, 'release')
const directMessageReleaseFile = join(fixtureDir, 'release-dm')
const pathKey = Object.keys(process.env).find((key) => key.toLowerCase() === 'path') ?? 'PATH'
test.use({
  orcaAppExtraEnv: { ORCA_BACKGROUND_LAUNCH: '1' },
  launchEnv: {
    [pathKey]: `${fixtureDir}${delimiter}${process.env[pathKey] ?? ''}`,
    STUDIO_OPS_FIXTURE_LOG: hostLog,
    STUDIO_OPS_DM_RELEASE: directMessageReleaseFile,
    STUDIO_OPS_FIXTURE_RELEASE: releaseFile
  }
})
test.afterAll(() => rmSync(fixtureDir, { recursive: true, force: true }))

test('repairs held attention and recovers an exact unknown reply in a hidden window @studio', async ({
  sharedPage: page,
  electronApp,
  testRepoPath
}, testInfo) => {
  test.setTimeout(180_000)
  const userData = await electronApp.evaluate(({ app }) => app.getPath('userData'))
  const { nativeHome, isolatedHome } = await electronApp.evaluate(({ app }) => ({
    nativeHome: process.env.CODEX_HOME ?? `${app.getPath('home')}/.codex`,
    isolatedHome: app.getPath('home')
  }))
  // The shared fixture already verifies this home is isolated from the developer's home.
  expect(relative(isolatedHome, nativeHome)).toBe('.codex')
  await electronApp.evaluate((_electron, nativeHome) => {
    process.env.STUDIO_OPS_NATIVE_HOME = nativeHome
  }, nativeHome)
  mkdirSync(nativeHome, { recursive: true })
  const nativeMetadata = new Database(join(nativeHome, 'state_5.sqlite'))
  nativeMetadata.exec('CREATE TABLE IF NOT EXISTS threads (id TEXT PRIMARY KEY, rollout_path TEXT)')
  nativeMetadata.close()
  expect(userData).not.toBe(
    join(process.env.HOME ?? '', 'Library/Application Support/agent-studio')
  )
  expect(
    await electronApp.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().some((window) => window.isVisible() || window.isFocused())
    )
  ).toBe(false)
  await page.evaluate(
    (root) => window.api.settings.set({ studioWorkspaceRoots: { local: root } }),
    testInfo.outputPath('studio-root')
  )
  const roomId = await page.evaluate(async (cwd) => {
    await window.api.managedAgents.upsert({
      id: 'e2e-room-codex',
      system: 'codex',
      displayName: 'E2E Codex',
      workspaceId: 'global-floating-terminal',
      workspacePath: cwd,
      providerSession: { key: 'session_id', id: 'e2e-room-codex-session' },
      providerSessionLifecycle: 'pending_first_turn',
      createdAt: '2026-08-29T12:00:00.000+08:00',
      lastOpenedAt: '2026-08-29T12:00:00.000+08:00',
      tabId: 'e2e-room-tab'
    })
    const result = await window.api.roomV2.createRoom({
      title: 'Studio Recovery Check',
      defaultPolicy: 'mention_only',
      memberAgentIds: ['e2e-room-codex'],
      idempotencyKey: 'studio-ops-room'
    })
    return result.room.id
  }, testRepoPath)
  const repository = new RoomV2Repository(join(userData, 'room-v2.sqlite'))
  const db = new Database(join(userData, 'room-v2.sqlite'))
  try {
    const held = repository.appendEvent({
      schemaVersion: 2,
      roomId,
      id: 'studio-ops-held',
      idempotencyKey: 'studio-ops-held',
      type: 'message',
      actor: { kind: 'operator', id: 'studio:local-user' },
      subjectAgentId: 'e2e-room-codex',
      body: 'STUDIO_OPS_HELD_MESSAGE',
      correlationId: 'studio-ops-held',
      createdAt: new Date().toISOString()
    }).event
    repository.putDelivery(
      deliveryRecord(held, wakeRequest(held), 'held', held.createdAt, 'room_mention_delivery_held')
    )
    await page.evaluate(() => window.__store?.getState().openProjectExtension('rooms'))
    await page.getByRole('button', { name: /^(View actions|查看处理方式)$/ }).click()
    const cdp = await page.context().newCDPSession(page)
    const capture = async (name: string) => {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
      const path = testInfo.outputPath(`${name}.png`)
      writeFileSync(path, Buffer.from(data, 'base64'))
      await testInfo.attach(name, { path, contentType: 'image/png' })
    }
    await capture('held-action')
    await page.getByRole('button', { name: /^(Cancel delivery|取消投递)$/ }).click()
    await expect.poll(() => repository.listDeliveries(held.id)[0]?.status).toBe('cancelled')
    expect(repository.listAttentionItems(roomId).every((item) => item.status === 'resolved')).toBe(
      true
    )
    db.exec(`CREATE TRIGGER studio_ops_reply_failure BEFORE INSERT ON room_events
      WHEN json_extract(NEW.event_json, '$.actor.kind') = 'agent'
      BEGIN SELECT RAISE(ABORT, 'room_fixture_write_refused'); END`)
    const eventId = await page.evaluate(async (roomId) => {
      const result = await window.api.roomV2.appendMessage({
        roomId,
        targetAgentIds: ['e2e-room-codex'],
        body: 'STUDIO_OPS_UNKNOWN_MESSAGE',
        idempotencyKey: 'studio-ops-unknown'
      })
      await window.api.roomV2.deliverMessage(result, 'e2e-room-codex')
      return result.id
    }, roomId)
    await expect
      .poll(() => repository.listDeliveries(eventId)[0]?.status, { timeout: 30_000 })
      .toBe('unknown')
    db.exec('DROP TRIGGER studio_ops_reply_failure')
    await page.getByRole('button', { name: /^(Refresh Room|刷新 Room)$/ }).click()
    await page.getByRole('button', { name: /^(View actions|查看处理方式)$/ }).click()
    await capture('unknown-action')
    await page
      .getByRole('button', { name: /^(Check original session receipt|核验原会话回执)$/ })
      .click()
    await page.getByRole('button', { name: /^(Restore verified reply|恢复已核验回信)$/ }).click()
    await expect(
      page
        .locator('[data-room-v2-timeline]')
        .getByText('STUDIO_OPS_VERIFIED_REPLY', { exact: true })
    ).toBeVisible()
    await expect.poll(() => repository.listDeliveries(eventId)[0]?.status).toBe('completed')
    expect(repository.listAttentionItems(roomId).every((item) => item.status === 'resolved')).toBe(
      true
    )
    await expect(page.getByRole('button', { name: /^(View actions|查看处理方式)$/ })).toHaveCount(0)
    expect(
      readFileSync(hostLog, 'utf8')
        .split('\n')
        .filter((line) => line === 'turn/start')
    ).toHaveLength(1)
    await capture('recovered-reply')
    await verifyStudioFolderQueue({
      page,
      roomId,
      cwd: testRepoPath,
      releaseFile,
      hostLog,
      userData,
      capture
    })
    await verifyStudioPendingActions({
      page,
      electronApp,
      repository,
      roomId,
      cwd: testRepoPath,
      capture
    })
    await verifyStudioDirectMessages({
      page,
      repository,
      cwd: testRepoPath,
      releaseFile: directMessageReleaseFile,
      capture
    })
    await verifyStudioRuntimeEvents({ page, electronApp, roomId, userData, capture })
    const discussionCounts = await verifyStudioDiscussions({ page, repository, capture })
    await testInfo.attach('discussion-response-counts', {
      body: JSON.stringify(discussionCounts),
      contentType: 'application/json'
    })
    if (process.env.STUDIO_DASHBOARD_READONLY_SNAPSHOT) {
      await captureReadonlyDashboard({
        page,
        electronApp,
        path: process.env.STUDIO_DASHBOARD_READONLY_SNAPSHOT,
        capture
      })
    }
    if (process.env.STUDIO_USAGE_READONLY_SNAPSHOT) {
      await captureReadonlyUsage({
        page,
        electronApp,
        path: process.env.STUDIO_USAGE_READONLY_SNAPSHOT,
        capture
      })
    }
    await cdp.detach()
  } finally {
    if (existsSync(hostLog)) {
      await testInfo.attach('local-protocol-host-calls', {
        body: readFileSync(hostLog),
        contentType: 'text/plain'
      })
    }
    db.exec('DROP TRIGGER IF EXISTS studio_ops_reply_failure')
    db.close()
    repository.close()
  }
})
