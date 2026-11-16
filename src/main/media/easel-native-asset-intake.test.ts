import { afterEach, expect, it } from 'vitest'
import {
  appendFileSync,
  createReadStream,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createEaselContentOperations } from './easel-content-operations'

let workspace = ''
afterEach(() => {
  if (workspace) {
    rmSync(workspace, { recursive: true, force: true })
  }
})

it('imports a picker-approved file beyond the old HTTP body cap as metadata and cold-reads the same bytes', async () => {
  workspace = mkdtempSync(join(tmpdir(), 'easel-native-intake-'))
  const source = join(workspace, 'public-report.csv')
  const header = 'source,count\n'
  const chunk = Buffer.from('fixture,1\n'.repeat(100_000))
  const expected = createHash('sha256').update(header)
  writeFileSync(source, header)
  for (let index = 0; index < 53; index++) {
    appendFileSync(source, chunk)
    expected.update(chunk)
  }
  const sha256 = `sha256:${expected.digest('hex')}`
  const byteLength = statSync(source).size
  expect(byteLength).toBeGreaterThan(50 * 1024 * 1024)
  const input = {
    bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
    python: process.env.ORCA_MEDIA_PYTHON,
    resolveContext: async () => ({ path: workspace, executionHostId: 'local' as const }),
    chooseFiles: async () => [source]
  }
  const imported = await createEaselContentOperations(input).importFiles()
  if (imported.value.kind !== 'assets') {
    throw new Error('Native intake must return asset metadata')
  }
  expect(imported.value.failures).toEqual([])
  expect(imported.value.items).toHaveLength(1)
  const item = imported.value.items[0]
  expect(item).toMatchObject({ name: 'public-report.csv', byteLength, sha256 })
  expect(Buffer.byteLength(JSON.stringify(imported))).toBeLessThan(8192)
  const saved = join(workspace, item.path)
  const actual = createHash('sha256')
  for await (const bytes of createReadStream(saved)) {
    actual.update(bytes)
  }
  expect(`sha256:${actual.digest('hex')}`).toBe(sha256)
  expect(statSync(saved).size).toBe(byteLength)
  const storedIndex = readFileSync(join(workspace, '.easel-studio', 'assets.json'))
  const cold = await createEaselContentOperations(input).execute({
    operation: 'assets.list',
    offset: 0,
    archived: false
  })
  expect(cold.value).toMatchObject({ kind: 'assets', items: imported.value.items })
  const repeated = await createEaselContentOperations(input).importFiles()
  expect(repeated.value).toMatchObject({ kind: 'assets', items: imported.value.items })
  expect(readFileSync(join(workspace, '.easel-studio', 'assets.json'))).toEqual(storedIndex)
})

it('retains distinct names and formats for equal bytes without changing legacy IDs or selection', async () => {
  workspace = mkdtempSync(join(tmpdir(), 'easel-native-intake-'))
  const csv = join(workspace, 'report.csv')
  const text = join(workspace, 'notes.txt')
  const body = 'source,count\nfixture,1\n'
  writeFileSync(csv, body)
  writeFileSync(text, body)
  const digest = createHash('sha256').update(body).digest('hex')
  const original = {
    id: digest.slice(0, 32),
    name: 'report.csv',
    path: `outputs/_inbox/studio-assets/${digest.slice(0, 32)}.csv`,
    kind: 'text',
    mediaType: 'text/csv',
    byteLength: Buffer.byteLength(body),
    sha256: `sha256:${digest}`,
    archived: false,
    createdAt: '2026-10-01T00:00:00Z',
    origin: 'upload'
  }
  mkdirSync(join(workspace, 'outputs/_inbox/studio-assets'), { recursive: true })
  mkdirSync(join(workspace, '.easel-studio'), { recursive: true })
  writeFileSync(join(workspace, original.path), body)
  writeFileSync(
    join(workspace, '.easel-studio/assets.json'),
    JSON.stringify({ version: 1, assets: [original] })
  )
  let picked = [csv]
  const input = {
    bundleRoot: join(process.cwd(), 'resources/plugins/launch/agent-studio.easel'),
    python: process.env.ORCA_MEDIA_PYTHON,
    resolveContext: async () => ({ path: workspace, executionHostId: 'local' as const }),
    chooseFiles: async () => picked
  }
  const legacy = await createEaselContentOperations(input).importFiles()
  if (legacy.value.kind !== 'assets') {
    throw new Error('Legacy asset metadata required')
  }
  expect(legacy.value.items).toEqual([original])
  await createEaselContentOperations(input).execute({
    operation: 'assets.select',
    ids: [original.id]
  })
  picked = [csv, text]
  const imported = await createEaselContentOperations(input).importFiles()
  if (imported.value.kind !== 'assets') {
    throw new Error('Both asset records required')
  }
  expect(imported.value.failures).toEqual([])
  expect(imported.value.items.map((item) => item.name)).toEqual(['report.csv', 'notes.txt'])
  expect(new Set(imported.value.items.map((item) => item.id)).size).toBe(2)
  expect(imported.value.items[0]).toEqual(original)
  expect(imported.value.items[1].mediaType).toBe('text/plain')
  expect(imported.value.items[1].sha256).toBe(original.sha256)
  for (const item of imported.value.items) {
    expect(readFileSync(join(workspace, item.path), 'utf8')).toBe(body)
  }
  const cold = await createEaselContentOperations(input).execute({
    operation: 'assets.list',
    offset: 0,
    archived: false
  })
  expect(cold.value).toMatchObject({
    kind: 'assets',
    selected: [original.id],
    total: 2,
    items: expect.arrayContaining(imported.value.items)
  })
  const before = readFileSync(join(workspace, '.easel-studio', 'assets.json'))
  expect((await createEaselContentOperations(input).importFiles()).value).toMatchObject({
    kind: 'assets',
    items: imported.value.items
  })
  expect(readFileSync(join(workspace, '.easel-studio', 'assets.json'))).toEqual(before)
  const renamed = join(workspace, 'notes.csv')
  writeFileSync(renamed, body)
  picked = [renamed]
  const sameFormat = await createEaselContentOperations(input).importFiles()
  if (sameFormat.value.kind !== 'assets') {
    throw new Error('Renamed asset required')
  }
  expect(sameFormat.value.items[0]).toMatchObject({ name: 'notes.csv', mediaType: 'text/csv' })
  expect(imported.value.items.map((item) => item.id)).not.toContain(sameFormat.value.items[0].id)
  expect(
    (
      await createEaselContentOperations(input).execute({
        operation: 'assets.list',
        offset: 0,
        archived: false
      })
    ).value
  ).toMatchObject({ kind: 'assets', selected: [original.id], total: 3 })
})
