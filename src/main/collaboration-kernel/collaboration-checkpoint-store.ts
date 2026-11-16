import {
  CollaborationCheckpointSchema,
  type CollaborationCheckpoint,
  type CollaborationScope
} from '../../shared/agent-studio/collaboration-kernel-types'
import type { CollaborationDatabase } from './collaboration-kernel-database'

type CheckpointRow = { checkpoint_json: string }

export class CollaborationCheckpointStore {
  constructor(private readonly db: CollaborationDatabase) {}

  append(input: unknown): CollaborationCheckpoint {
    const checkpoint = CollaborationCheckpointSchema.parse(input)
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const latest = this.db
        .prepare(
          `SELECT checkpoint_json FROM collaboration_checkpoints
            WHERE stream_kind = ? AND stream_id = ?
            ORDER BY sequence DESC LIMIT 1`
        )
        .get(checkpoint.stream.kind, checkpoint.stream.id) as CheckpointRow | undefined
      const previous = latest
        ? CollaborationCheckpointSchema.parse(JSON.parse(latest.checkpoint_json))
        : null
      if (checkpoint.sequence !== (previous?.sequence ?? 0) + 1) {
        throw new Error('collaboration_checkpoint_sequence_conflict')
      }
      if (
        (previous && checkpoint.previousCheckpointId !== previous.checkpointId) ||
        (!previous && checkpoint.previousCheckpointId)
      ) {
        throw new Error('collaboration_checkpoint_previous_conflict')
      }
      this.db
        .prepare(
          `INSERT INTO collaboration_checkpoints (
             checkpoint_id, stream_kind, stream_id, sequence, correlation_id,
             causation_id, idempotency_key, checkpoint_json, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          checkpoint.checkpointId,
          checkpoint.stream.kind,
          checkpoint.stream.id,
          checkpoint.sequence,
          checkpoint.correlation.correlationId,
          checkpoint.correlation.causationId ?? null,
          checkpoint.correlation.idempotencyKey,
          JSON.stringify(checkpoint),
          checkpoint.createdAt
        )
      this.db.exec('COMMIT')
      return checkpoint
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  getLatest(
    streamKind: CollaborationScope['kind'],
    streamId: string
  ): CollaborationCheckpoint | null {
    const row = this.db
      .prepare(
        `SELECT checkpoint_json FROM collaboration_checkpoints
          WHERE stream_kind = ? AND stream_id = ?
          ORDER BY sequence DESC LIMIT 1`
      )
      .get(streamKind, streamId) as CheckpointRow | undefined
    return row ? CollaborationCheckpointSchema.parse(JSON.parse(row.checkpoint_json)) : null
  }

  get(checkpointId: string): CollaborationCheckpoint | null {
    const row = this.db
      .prepare('SELECT checkpoint_json FROM collaboration_checkpoints WHERE checkpoint_id = ?')
      .get(checkpointId) as CheckpointRow | undefined
    return row ? CollaborationCheckpointSchema.parse(JSON.parse(row.checkpoint_json)) : null
  }
}
