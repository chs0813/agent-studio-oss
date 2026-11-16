import Database from '../sqlite/sync-database'
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { chmod, copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { N8nStudioWorkflowImporter } from './n8n-studio-workflow-importer'
import { WorkflowV2DefinitionService } from '../workflow-v2/workflow-v2-definition-service'

const SnapshotManifest = z.object({
  sourceKernelSchema: z.literal(13),
  snapshotSha256: z.string().regex(/^[a-f0-9]{64}$/),
  publishedVersionCount: z.literal(12),
  workflowRunCount: z.literal(0),
  automationCount: z.literal(0),
  automationRunCount: z.literal(0),
  readonlyBackup: z.literal(true)
})
const NameRow = z.object({ name: z.string() })
const PublishedVersionRow = z.object({
  workflow_id: z.string(),
  version: z.number().int().positive(),
  definition_json: z.string(),
  plan_hash: z.string(),
  published_at: z.string()
})
const identifier = (value: string) => `"${value.replaceAll('"', '""')}"`
const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')

function verifyRetainedVersionReader(
  repository: CollaborationKernelRepository,
  versions: z.infer<typeof PublishedVersionRow>[]
) {
  const reader = new WorkflowV2DefinitionService({ repository })
  expect(reader.list()).toEqual(repository.listWorkflowDefinitions())
  for (const version of versions) {
    expect(reader.get({ workflowId: version.workflow_id, version: version.version })).toMatchObject(
      {
        definition: JSON.parse(version.definition_json),
        planHash: version.plan_hash
      }
    )
  }
}

function savedTables(db: Database.Database) {
  const tables = z
    .array(NameRow)
    .parse(
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
        )
        .all()
    )
  return tables.map(({ name }) => {
    const columns = z
      .array(NameRow)
      .parse(db.prepare(`PRAGMA table_info(${identifier(name)})`).all())
      .map((column) => column.name)
    return { name, columns, ...savedRows(db, name, columns) }
  })
}

function savedRows(db: Database.Database, name: string, columns: string[]) {
  const rows = db
    .prepare(`SELECT ${columns.map(identifier).join(',')} FROM ${identifier(name)}`)
    .all()
    .map((row) => JSON.stringify(row))
    .sort()
  return { count: rows.length, sha256: sha256(JSON.stringify(rows)) }
}

function verifyMigratedTables(path: string, before: ReturnType<typeof savedTables>) {
  const db = new Database(path, { readonly: true, fileMustExist: true })
  try {
    expect(db.pragma('user_version', { simple: true })).toBe(17)
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok')
    for (const table of before) {
      expect(savedRows(db, table.name, table.columns)).toEqual({
        count: table.count,
        sha256: table.sha256
      })
    }
  } finally {
    db.close()
  }
}

/** Reads a pre-created private backup; the current owner only opens a new isolated copy. */
it.skipIf(process.env.ORCA_REAL_N8N_LEGACY_HISTORY !== '1')(
  'upgrades the installed schema-13 history copy without changing any saved row or admitting work',
  async () => {
    const input = process.env.N8N_LEGACY_HISTORY_SNAPSHOT
    if (!input) {
      throw new Error('private_history_snapshot_required')
    }
    const source = join(input, 'snapshot.sqlite')
    const manifest = SnapshotManifest.parse(
      JSON.parse(await readFile(join(input, 'snapshot-manifest.json'), 'utf8'))
    )
    const beforeSha = sha256(await readFile(source))
    expect(beforeSha).toBe(manifest.snapshotSha256)
    const directory = await mkdtemp(
      join(process.env.N8N_LEGACY_HISTORY_PROOF_PARENT ?? tmpdir(), 'studio-n8n-legacy-copy-')
    )
    await chmod(directory, 0o700)
    const migrated = join(directory, 'migrated.sqlite')
    await copyFile(source, migrated, constants.COPYFILE_EXCL)
    await chmod(migrated, 0o600)
    const original = new Database(source, { readonly: true, fileMustExist: true })
    const before = savedTables(original)
    const versions = z
      .array(PublishedVersionRow)
      .parse(
        original
          .prepare(
            'SELECT workflow_id, version, definition_json, plan_hash, published_at FROM workflow_definition_versions ORDER BY workflow_id, version'
          )
          .all()
      )
    expect(original.pragma('user_version', { simple: true })).toBe(13)
    expect(original.pragma('integrity_check', { simple: true })).toBe('ok')
    expect(versions).toHaveLength(12)
    original.close()
    const repository = new CollaborationKernelRepository(migrated)
    let convertible = 0
    const unsupported: Record<string, number> = {}
    const importer = new N8nStudioWorkflowImporter(
      {
        status: () => ({
          running: false,
          connectionId: null,
          bridgeUrl: null,
          protectionGap: null,
          capabilities: { task: false, status: false, cancel: false, retry: false, output: false }
        }),
        workflowAgents: () => [],
        credentialForN8n: () => {
          throw new Error('migration_preview_must_not_install_credentials')
        }
      },
      {
        installNativeBridgeCredential: async () => {
          throw new Error('migration_preview_must_not_install_credentials')
        },
        createWorkflow: async () => {
          throw new Error('migration_preview_must_not_create_workflows')
        }
      },
      {
        connectionId: '00000000-0000-4000-8000-000000000001',
        engineConnectionId: 'n8n-tag:offline-history-preview'
      }
    )
    try {
      verifyRetainedVersionReader(repository, versions)
      expect(repository.getN8nWorkflowLaunchJournal().list()).toEqual([])
      for (const version of versions) {
        const restored = repository.getPublishedWorkflowDefinition(
          version.workflow_id,
          version.version
        )
        expect(restored).toEqual({
          definition: JSON.parse(version.definition_json),
          planHash: version.plan_hash,
          publishedAt: version.published_at
        })
        try {
          const preview = importer.preview({
            connectionId: '00000000-0000-4000-8000-000000000001',
            text: version.definition_json
          })
          expect(preview.ready).toBe(false)
          expect(preview.sourceHash).toBe(`sha256:${sha256(version.definition_json)}`)
          convertible++
        } catch (error) {
          if (!(error instanceof Error) || !error.message.startsWith('n8n_studio_conversion_')) {
            throw error
          }
          const reason = error.message.split(':')[0]
          unsupported[reason] = (unsupported[reason] ?? 0) + 1
        }
      }
    } finally {
      repository.close()
    }
    verifyMigratedTables(migrated, before)
    const restored = join(directory, 'restored.sqlite')
    await copyFile(source, restored, constants.COPYFILE_EXCL)
    await chmod(restored, 0o600)
    const recovered = new CollaborationKernelRepository(restored)
    try {
      verifyRetainedVersionReader(recovered, versions)
      expect(recovered.getN8nWorkflowLaunchJournal().list()).toEqual([])
      for (const version of versions) {
        expect(
          recovered.getPublishedWorkflowDefinition(version.workflow_id, version.version)
        ).toEqual({
          definition: JSON.parse(version.definition_json),
          planHash: version.plan_hash,
          publishedAt: version.published_at
        })
      }
    } finally {
      recovered.close()
    }
    verifyMigratedTables(restored, before)
    expect(sha256(await readFile(source))).toBe(beforeSha)
    await writeFile(
      join(directory, 'result.json'),
      JSON.stringify(
        {
          status: 'pass',
          sourceSchema: 13,
          migratedSchema: 17,
          historicalTablesPreserved: before,
          publishedVersionsRead: versions.length,
          offlineConvertibleDefinitions: convertible,
          unsupported,
          originalSnapshotSha256: beforeSha,
          newAdmissions: 0,
          backupRestoreVerified: true,
          retainedVersionReaderVerified: true,
          sqliteIntegrity: 'ok',
          productionUpdated: false,
          build: false,
          push: false
        },
        null,
        2
      )
    )
    console.log(JSON.stringify({ status: 'pass', receipt: join(directory, 'result.json') }))
  }
)
