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
import Database from '../../src/main/sqlite/sync-database'

const fixtureDir = mkdtempSync(join(tmpdir(), 'studio-approval-host-'))
for (const name of [
  'studio-ops-codex-host.cjs',
  'studio-discussion-codex-turn.cjs',
  'studio-approval-codex-turn.cjs'
]) {
  writeFileSync(
    join(fixtureDir, name),
    readFileSync(join(process.cwd(), 'tests/e2e/fixtures', name))
  )
}
const hostScript = join(fixtureDir, 'studio-ops-codex-host.cjs')
writeFileSync(
  join(fixtureDir, 'codex'),
  `#!${process.execPath}\n${readFileSync(hostScript, 'utf8')}`
)
chmodSync(join(fixtureDir, 'codex'), 0o755)
writeFileSync(join(fixtureDir, 'codex.cmd'), `@"${process.execPath}" "${hostScript}" %*\r\n`)
const pathKey = Object.keys(process.env).find((key) => key.toLowerCase() === 'path') ?? 'PATH'
test.use({
  orcaAppExtraEnv: { ORCA_BACKGROUND_LAUNCH: '1' },
  launchEnv: {
    [pathKey]: `${fixtureDir}${delimiter}${process.env[pathKey] ?? ''}`,
    STUDIO_OPS_FIXTURE_LOG: join(fixtureDir, 'calls.log')
  }
})
test.afterAll(() => rmSync(fixtureDir, { recursive: true, force: true }))

test('routes approval to the actual superior, reports to the requester, escalates and generates a digest in the background @studio', async ({
  sharedPage: page,
  electronApp
}, info) => {
  test.setTimeout(180_000)
  const electronProcess = electronApp.process()
  const exits: string[] = []
  electronProcess.once('exit', (code, signal) => exits.push(`${code}:${signal}`))
  const paths = await electronApp.evaluate(({ app }) => ({
    userData: app.getPath('userData'),
    home: app.getPath('home'),
    nativeHome: process.env.CODEX_HOME ?? `${app.getPath('home')}/.codex`
  }))
  expect(relative(paths.home, paths.nativeHome)).toBe('.codex')
  await electronApp.evaluate((_electron, home) => {
    process.env.STUDIO_OPS_NATIVE_HOME = home
  }, paths.nativeHome)
  mkdirSync(paths.nativeHome, { recursive: true })
  const metadata = new Database(join(paths.nativeHome, 'state_5.sqlite'))
  metadata.exec('CREATE TABLE IF NOT EXISTS threads (id TEXT PRIMARY KEY, rollout_path TEXT)')
  metadata.close()
  const requesterPath = info.outputPath('requester')
  const superiorPath = info.outputPath('superior')
  for (const path of [requesterPath, superiorPath]) {
    mkdirSync(path, { recursive: true })
    writeFileSync(join(path, 'AGENTS.md'), '# Isolated WP16 protocol fixture\n')
  }
  const roomId = await page.evaluate(
    async ({ requesterPath, superiorPath, workspaceRoot }) => {
      await window.api.settings.set({
        studioWorkspaceRoots: { local: workspaceRoot },
        studioRuntimeParameters: {
          pendingSystemNotifications: false,
          approvalDigestNotifications: false
        }
      })
      const api = window.api.managedAgents
      for (const [id, workspacePath] of [
        ['e2e-room-codex', requesterPath],
        ['e2e-room-grok', superiorPath]
      ]) {
        await api.upsert({
          id,
          displayName: id,
          system: 'codex',
          workspaceId: 'global-floating-terminal',
          workspacePath,
          ...(id === 'e2e-room-codex'
            ? {
                providerSession: { key: 'session_id', id: `${id}-session` },
                providerSessionLifecycle: 'pending_first_turn' as const
              }
            : {}),
          createdAt: new Date().toISOString(),
          lastOpenedAt: null,
          tabId: null
        })
      }
      await window.api.roomV2.setupChief({ agentId: 'e2e-room-grok' })
      const { unitId } = await window.api.roomV2.createDepartment({
        name: '开发部',
        purpose: 'WP16后台验收'
      })
      let directory = await api.getDirectory()
      const unit = directory.organizationUnits?.find((entry) => entry.id === unitId)
      if (!unit?.leadRoleId) {
        throw new Error('studio_approval_fixture_lead_missing')
      }
      await api.saveProfile({
        agentId: 'e2e-room-codex',
        expectedRevision:
          directory.profiles.find((profile) => profile.agentId === 'e2e-room-codex')?.revision ?? 0,
        assignments: [{ projectId: null, roleIds: [unit.leadRoleId], responsibilities: '验收申请' }]
      })
      const department = await window.api.roomV2.setupDepartment({
        unitId,
        leadRoleId: unit.leadRoleId,
        projectId: null
      })
      directory = await api.getDirectory()
      await api.saveApprovalPolicy({
        expectedRevision: directory.revision,
        policy: { schemaVersion: 1, global: { conversation: { mode: 'superior' } } }
      })
      const settings = await window.api.settings.get()
      await window.api.settings.set({
        studioRuntimeParameters: {
          ...settings.studioRuntimeParameters,
          approvalDigestTime: '00:00',
          approvalDigestNotifications: false
        }
      })
      const request = await window.api.roomV2.appendMessage({
        roomId: department.roomId,
        targetAgentIds: ['e2e-room-codex'],
        body: 'STUDIO_WP16_REQUEST 请向上级申请协作。',
        idempotencyKey: 'wp16-request'
      })
      await window.api.roomV2.deliverMessage(request, 'e2e-room-codex')
      return department.roomId
    },
    { requesterPath, superiorPath, workspaceRoot: info.outputPath('studio-root') }
  )
  const repository = new RoomV2Repository(join(paths.userData, 'room-v2.sqlite'))
  try {
    const events = () => repository.listEvents(roomId, { limit: 100 }).events
    await expect
      .poll(() => events().find((event) => event.approvalRecord?.kind === 'conversation'), {
        timeout: 60_000
      })
      .toBeTruthy()
    const request = events().find((event) => event.approvalRecord?.kind === 'conversation')
    if (!request) {
      throw new Error('studio_approval_fixture_request_missing')
    }
    expect(request.approvalRecord?.route).toMatchObject({
      mode: 'superior',
      approverId: 'e2e-room-grok'
    })
    await expect
      .poll(() => events().find((event) => event.approvalRecord?.decision === 'approve'), {
        timeout: 60_000
      })
      .toBeTruthy()
    const decision = events().find((event) => event.approvalRecord?.decision === 'approve')
    expect(decision?.actor).toEqual({ kind: 'agent', id: 'e2e-room-grok' })
    await expect
      .poll(
        () =>
          events().filter(
            (event) =>
              event.actor.kind === 'agent' &&
              event.actor.id === 'e2e-room-codex' &&
              event.causationId === decision?.id
          ).length,
        { timeout: 60_000 }
      )
      .toBeGreaterThan(0)
    const now = new Date().toISOString()
    const overdue = repository.appendEvent({
      schemaVersion: 2,
      id: 'studio-approval-timeout-e2e',
      idempotencyKey: 'studio-approval-timeout-e2e',
      roomId,
      type: 'message',
      actor: { kind: 'agent', id: 'e2e-room-codex' },
      correlationId: 'studio-approval-timeout-e2e',
      body: 'STUDIO_WP16_TIMEOUT',
      createdAt: now,
      approvalRecord: {
        kind: 'conversation',
        requestId: 'studio-approval-timeout-e2e',
        requesterId: 'e2e-room-codex',
        route: {
          mode: 'superior',
          approverId: 'e2e-room-grok',
          policyRevision: 0,
          source: 'global',
          conditionsHit: [],
          escalations: [],
          expiresAt: new Date(Date.now() - 60_000).toISOString(),
          rule: { mode: 'superior', timeout: { minutes: 1, action: 'operator' } }
        }
      }
    }).event
    repository.putAttentionItem({
      schemaVersion: 2,
      id: overdue.id,
      roomId,
      source: { kind: 'event', id: overdue.id },
      category: 'approval_required',
      status: 'open',
      createdAt: now,
      updatedAt: now
    })
    await expect
      .poll(() => repository.latestApprovalRoute(overdue)?.approvalRecord?.route.mode, {
        timeout: 60_000
      })
      .toBe('operator')
    expect(
      repository.listAttentionItems(roomId).find((item) => item.id === overdue.id)?.status
    ).toBe('open')
    await expect
      .poll(
        () => repository.runtimeEvents.latest('approval', 'studio:approval-digest')?.approvalDigest,
        { timeout: 60_000 }
      )
      .toBeTruthy()
    expect(
      await electronApp.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().some((window) => window.isVisible() || window.isFocused())
      )
    ).toBe(false)
    await page.screenshot({ path: info.outputPath('wp16-background.png') })
  } finally {
    await info.attach('wp16-process-lifecycle', {
      body: JSON.stringify({
        exits,
        exitCode: electronProcess.exitCode,
        signalCode: electronProcess.signalCode
      }),
      contentType: 'application/json'
    })
    await info.attach('wp16-room-events', {
      body: JSON.stringify(
        repository.listRooms().map((room) => ({
          room,
          events: repository.listEvents(room.id, { limit: 100 }).events,
          attention: repository.listAttentionItems(room.id)
        }))
      ),
      contentType: 'application/json'
    })
    const log = join(fixtureDir, 'calls.log')
    if (existsSync(log)) {
      await info.attach('wp16-native-fixture', {
        body: readFileSync(log),
        contentType: 'text/plain'
      })
    }
    await info.attach('wp16-dashboard', {
      body: JSON.stringify(await page.evaluate(() => window.api.studioDashboard.getSnapshot())),
      contentType: 'application/json'
    })
    repository.close()
  }
})
