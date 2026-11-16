import { createHash } from 'node:crypto'
import { chmod, copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import Database from '../sqlite/sync-database'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { WorkflowDefinitionV2Schema } from '../../shared/agent-studio/workflow-v2-types'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { WorkflowV2DefinitionService } from './workflow-v2-definition-service'

const Snapshot = z.object({ snapshotSha256: z.string(), sourceKernelSchema: z.number().int() })
const Version = z.object({
  workflow_id: z.string(),
  version: z.number().int(),
  definition_json: z.string(),
  plan_hash: z.string(),
  published_at: z.string()
})
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
function retainedVersions(db: Database.Database) {
  return z
    .array(Version)
    .parse(
      db
        .prepare(
          'SELECT workflow_id,version,definition_json,plan_hash,published_at FROM workflow_definition_versions ORDER BY workflow_id,version'
        )
        .all()
    )
}

/** Private consistent backup only; never open the production database for migration. */
it.skipIf(process.env.ORCA_REAL_RETAINED_HISTORY_READER !== '1')(
  'reads every installed immutable version without exposing fresh execution',
  async () => {
    const input = process.env.ORCA_RETAINED_HISTORY_SNAPSHOT
    if (!input) {
      throw new Error('private_retained_snapshot_required')
    }
    const source = join(input, 'snapshot.sqlite')
    const manifest = Snapshot.parse(
      JSON.parse(await readFile(join(input, 'snapshot-manifest.json'), 'utf8'))
    )
    const sourceSha = digest(await readFile(source))
    expect(sourceSha).toBe(manifest.snapshotSha256)
    const original = new Database(source, { readonly: true, fileMustExist: true })
    const rows = retainedVersions(original)
    expect(original.pragma('user_version', { simple: true })).toBe(manifest.sourceKernelSchema)
    expect(original.pragma('integrity_check', { simple: true })).toBe('ok')
    original.close()
    expect(rows.length).toBeGreaterThan(0)
    const directory = await mkdtemp(join(tmpdir(), 'studio-retained-reader-'))
    await chmod(directory, 0o700)
    const target = join(directory, 'reader.sqlite')
    await copyFile(source, target, constants.COPYFILE_EXCL)
    await chmod(target, 0o600)
    const repository = new CollaborationKernelRepository(target)
    try {
      const reader = new WorkflowV2DefinitionService({ repository })
      expect('run' in reader).toBe(false)
      expect(
        reader
          .list()
          .map((row) => row.workflowId)
          .sort()
      ).toEqual([...new Set(rows.map((row) => row.workflow_id))].sort())
      for (const row of rows) {
        const record = reader.get({ workflowId: row.workflow_id, version: row.version })
        if (!record) {
          throw new Error('retained_version_missing')
        }
        expect(record.planHash).toBe(row.plan_hash)
        expect(record.publishedAt).toBe(row.published_at)
        // Compare digests, so a failed assertion cannot dump original prompts or content.
        expect(digest(JSON.stringify(record.definition))).toBe(
          digest(JSON.stringify(WorkflowDefinitionV2Schema.parse(JSON.parse(row.definition_json))))
        )
      }
    } finally {
      repository.close()
    }
    const after = new Database(target, { readonly: true, fileMustExist: true })
    const readerKernelSchema = z
      .number()
      .int()
      .parse(after.pragma('user_version', { simple: true }))
    expect(readerKernelSchema).toBe(17)
    const rowsPreserved =
      digest(JSON.stringify(retainedVersions(after))) === digest(JSON.stringify(rows))
    expect(rowsPreserved).toBe(true)
    expect(after.pragma('integrity_check', { simple: true })).toBe('ok')
    after.close()
    expect(digest(await readFile(source))).toBe(sourceSha)
    const evidence = process.env.ORCA_RETAINED_HISTORY_EVIDENCE
    if (evidence) {
      await writeFile(
        evidence,
        JSON.stringify(
          {
            status: 'pass',
            sourceKernelSchema: manifest.sourceKernelSchema,
            readerKernelSchema,
            publishedVersionsRead: rows.length,
            sourceSnapshotSha256: sourceSha,
            rowsPreserved,
            originalSnapshotUnchanged: true,
            freshExecutionApi: false,
            newAdmissions: 0,
            productionUpdated: false
          },
          null,
          2
        ),
        { mode: 0o600 }
      )
    }
  }
)
