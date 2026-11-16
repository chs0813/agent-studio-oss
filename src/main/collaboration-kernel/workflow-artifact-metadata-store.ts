import {
  WorkflowArtifactMetadataSchema,
  type WorkflowArtifactMetadata
} from '../../shared/agent-studio/collaboration-kernel-types'
import type { CollaborationDatabase } from './collaboration-kernel-database'
import { withImmediateTransaction } from './collaboration-transaction'

type ArtifactRow = { artifact_json: string }

/** Durable identity/metadata registry; artifact bodies are never copied here. */
export class WorkflowArtifactMetadataStore {
  constructor(private readonly db: CollaborationDatabase) {}

  put(input: unknown): { replayed: boolean; metadata: WorkflowArtifactMetadata } {
    const metadata = WorkflowArtifactMetadataSchema.parse(input)
    return withImmediateTransaction(this.db, () => {
      const serialized = JSON.stringify(metadata)
      const existing = this.db
        .prepare('SELECT artifact_json FROM workflow_artifact_metadata WHERE artifact_id = ?')
        .get(metadata.artifactId) as ArtifactRow | undefined
      if (existing) {
        if (existing.artifact_json !== serialized) {
          throw new Error('workflow_artifact_metadata_conflict')
        }
        return { replayed: true, metadata }
      }
      this.db
        .prepare(
          `INSERT INTO workflow_artifact_metadata (
             artifact_id, scope_kind, scope_id, artifact_json, created_at
           ) VALUES (?, ?, ?, ?, ?)`
        )
        .run(
          metadata.artifactId,
          metadata.scope.kind,
          metadata.scope.id,
          serialized,
          metadata.createdAt
        )
      return { replayed: false, metadata }
    })
  }

  get(artifactId: string): WorkflowArtifactMetadata | null {
    const row = this.db
      .prepare('SELECT artifact_json FROM workflow_artifact_metadata WHERE artifact_id = ?')
      .get(artifactId) as ArtifactRow | undefined
    return row ? WorkflowArtifactMetadataSchema.parse(JSON.parse(row.artifact_json)) : null
  }

  referencedUris(uris: readonly string[], prefixes: readonly string[] = []): string[] {
    const found = new Set<string>()
    for (let offset = 0; offset < uris.length; offset += 200) {
      const batch = uris.slice(offset, offset + 200)
      const rows = this.db
        .prepare(
          `SELECT artifact_json FROM workflow_artifact_metadata
         WHERE json_extract(artifact_json, '$.uri') IN (${batch.map(() => '?').join(',')})`
        )
        .all(...batch)
      for (const row of rows) {
        const parsed = WorkflowArtifactMetadataSchema.parse(
          JSON.parse(requireArtifactRow(row).artifact_json)
        )
        found.add(parsed.uri)
      }
    }
    for (let offset = 0; offset < prefixes.length; offset += 200) {
      const batch = prefixes.slice(offset, offset + 200)
      const rows = this.db
        .prepare(
          `SELECT artifact_json FROM workflow_artifact_metadata WHERE ${batch.map(() => "instr(json_extract(artifact_json, '$.uri'), ?) = 1").join(' OR ')}`
        )
        .all(...batch)
      for (const row of rows) {
        found.add(
          WorkflowArtifactMetadataSchema.parse(JSON.parse(requireArtifactRow(row).artifact_json))
            .uri
        )
      }
    }
    return [...found]
  }
}

function requireArtifactRow(value: unknown): ArtifactRow {
  if (
    typeof value === 'object' &&
    value !== null &&
    'artifact_json' in value &&
    typeof value.artifact_json === 'string'
  ) {
    return { artifact_json: value.artifact_json }
  }
  throw new Error('workflow_artifact_metadata_invalid')
}
