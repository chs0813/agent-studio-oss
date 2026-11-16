import { join } from 'node:path'
import Database from '../../src/main/sqlite/sync-database'
import { WorkflowArtifactMetadataStore } from '../../src/main/collaboration-kernel/workflow-artifact-metadata-store'
import { retainedEaselAssetPaths } from '../../src/main/media/easel-asset-reference-lookup'
import type { EaselExecutionContext } from '../../src/main/media/easel-module-execution'

/** Read the original isolated acceptance owners after admission, without opening another writer. */
export function readAcceptanceAssetReferences(
  context: EaselExecutionContext,
  paths: readonly string[]
): string[] {
  const database = new Database(join(context.path, 'kernel.sqlite'), {
    readonly: true,
    fileMustExist: true
  })
  try {
    const artifacts = new WorkflowArtifactMetadataStore(database)
    return retainedEaselAssetPaths(context, paths, {
      repository: { getReferencedArtifactUris: (uris) => artifacts.referencedUris(uris) },
      queueDatabasePath: join(context.path, 'queue.sqlite'),
      // This isolated case has no TaskBus or legacy workflow records.
      store: { getTaskBusRecords: () => [], getWorkflowRuns: () => [] }
    })
  } finally {
    database.close()
  }
}
