import { afterEach, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createEaselContentOperations } from './easel-content-operations'
import { createEaselMigrationSourceGrants } from './easel-migration-source-grants'
import { easelContentReadSchema } from '../../shared/media/easel-content-requests'

let directory = ''
afterEach(() => {
  if (directory) {
    rmSync(directory, { recursive: true, force: true })
  }
})
const history = {
  format: 'easel-browser-ui',
  version: 1,
  exportedAt: '2026-10-14T10:00:00.000Z',
  storage: {
    easel_sessions: [
      {
        id: 'old-session',
        title: 'Original conversation',
        created: 1700000000000,
        archived: true,
        messages: [
          {
            role: 'user',
            content: 'ORIGINAL PRIVATE MESSAGE',
            attachments: [{ id: 'old-file', name: 'source.mp4', path: 'outputs/old.mp4' }]
          }
        ]
      }
    ],
    postcraft_sessions: [
      { id: 'old-session', title: 'Other retained alias', created: 1700000000001, messages: [] }
    ]
  }
}
async function fixture() {
  directory = realpathSync(mkdtempSync(join(tmpdir(), 'easel-conversation-')))
  const workspace = join(directory, 'workspace')
  const legacy = join(directory, 'legacy')
  mkdirSync(workspace)
  mkdirSync(legacy)
  const original = join(legacy, 'easel-browser-ui.json')
  const raw = JSON.stringify(history)
  writeFileSync(original, raw)
  const options = {
    bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
    chooseFiles: async () => [],
    chooseLegacyDirectory: async () => legacy,
    resolveContext: async () => ({ path: workspace, executionHostId: 'local' as const }),
    legacySourceGrants: createEaselMigrationSourceGrants(join(directory, 'settings'))
  }
  const service = createEaselContentOperations(options)
  const plan = await service.importLegacy()
  if (plan.value.kind !== 'migration') {
    throw new Error('Migration required')
  }
  await service.execute({ operation: 'migrations.apply', id: plan.value.entry.id })
  const assets = await service.execute({ operation: 'assets.list', archived: false, offset: 0 })
  if (assets.value.kind !== 'assets') {
    throw new Error('Assets required')
  }
  return {
    service,
    reload: () => createEaselContentOperations(options),
    workspace,
    original,
    raw,
    asset: assets.value.items[0]
  }
}
it('lists both original aliases and prepares a reference to exactly the selected history without copying messages or changing files', async () => {
  const f = await fixture()
  const listed = await f.service.execute({ operation: 'chat.sessions', assetId: f.asset.id })
  expect(listed.value).toMatchObject({
    kind: 'conversation_sessions',
    sessions: [
      { storageKey: 'easel_sessions', id: 'old-session', messageCount: 1, archived: true },
      { storageKey: 'postcraft_sessions', id: 'old-session', messageCount: 0 }
    ]
  })
  const result = await f.service.execute({
    operation: 'chat.prepare',
    assetId: f.asset.id,
    storageKey: 'easel_sessions',
    sessionId: 'old-session',
    text: 'Continue this topic'
  })
  expect(result.value.kind).toBe('conversation_task')
  if (result.value.kind !== 'conversation_task') {
    throw new Error('Conversation draft required')
  }
  expect(result.value.source).toMatchObject({
    assetId: f.asset.id,
    sessionId: 'old-session',
    storageKey: 'easel_sessions',
    sha256: f.asset.sha256
  })
  expect(result.value.prompt).toContain('Continue this topic')
  expect(result.value.prompt).not.toContain('ORIGINAL PRIVATE MESSAGE')
  expect(readFileSync(f.original, 'utf8')).toBe(f.raw)
  expect(readFileSync(join(f.workspace, f.asset.path), 'utf8')).toBe(f.raw)
  const cold = await f.reload().execute({
    operation: 'chat.prepare',
    assetId: f.asset.id,
    storageKey: 'postcraft_sessions',
    sessionId: 'old-session',
    text: 'Use the other retained alias'
  })
  expect(cold.value).toMatchObject({
    kind: 'conversation_task',
    source: { title: 'Other retained alias', storageKey: 'postcraft_sessions' }
  })
})
it('rejects missing sessions, changed imported files and arbitrary caller paths while preserving history', async () => {
  const f = await fixture()
  await expect(
    f.service.execute({
      operation: 'chat.prepare',
      assetId: f.asset.id,
      storageKey: 'easel_sessions',
      sessionId: 'missing',
      text: 'Question'
    })
  ).rejects.toThrow('unambiguous')
  writeFileSync(
    join(f.workspace, f.asset.path),
    JSON.stringify({ ...history, exportedAt: '2026-10-15T00:00:00Z' })
  )
  await expect(
    f.service.execute({ operation: 'chat.sessions', assetId: f.asset.id })
  ).rejects.toThrow('changed since import')
  expect(
    easelContentReadSchema.safeParse({
      operation: 'chat.sessions',
      assetId: f.asset.id,
      path: '/other/account.json'
    }).success
  ).toBe(false)
  expect(
    easelContentReadSchema.safeParse({
      operation: 'chat.prepare',
      assetId: null,
      storageKey: 'easel_sessions',
      sessionId: 'old-session',
      text: 'Question'
    }).success
  ).toBe(false)
  expect(readFileSync(f.original, 'utf8')).toBe(f.raw)
})
it('prepares ordinary native conversation input without creating content state or assuming a legacy session', async () => {
  directory = realpathSync(mkdtempSync(join(tmpdir(), 'easel-conversation-plain-')))
  const service = createEaselContentOperations({
    bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
    chooseFiles: async () => [],
    resolveContext: async () => ({ path: directory, executionHostId: 'local' })
  })
  const result = await service.execute({
    operation: 'chat.prepare',
    assetId: null,
    sessionId: null,
    storageKey: null,
    text: 'A normal question'
  })
  expect(result.value).toEqual({
    kind: 'conversation_task',
    prompt: 'A normal question',
    workspacePath: directory,
    source: null
  })
  expect(() => readFileSync(join(directory, '.easel-studio/assets.json'))).toThrow()
})
it('keeps the existing SSH execution boundary and does not fall back to a local conversation source', async () => {
  const service = createEaselContentOperations({
    bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
    chooseFiles: async () => [],
    resolveContext: async () => ({ path: '/foreign', executionHostId: 'ssh:fixture' })
  })
  await expect(
    service.execute({
      operation: 'chat.prepare',
      assetId: null,
      sessionId: null,
      storageKey: null,
      text: 'Question'
    })
  ).rejects.toThrow('no local fallback')
})
