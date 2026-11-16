import {
  WorkflowDefinitionV2SummarySchema,
  WorkflowDefinitionV2Schema,
  WorkflowDefinitionV2RecordSchema,
  type WorkflowDefinitionV2,
  type WorkflowDefinitionV2Record,
  type WorkflowDefinitionV2Summary
} from '../../shared/agent-studio/workflow-v2-types'
import type { CollaborationDatabase } from './collaboration-kernel-database'
import { withImmediateTransaction } from './collaboration-transaction'
import {
  parseDraft,
  parsePublished,
  type DraftRow,
  type PublishedRow
} from './workflow-definition-store-codec'

type WorkflowIdRow = { workflow_id: string }

/** Studio's sole definition owner; published versions and retained historical reads stay immutable. */
export class CollaborationWorkflowDefinitionStore {
  constructor(private readonly db: CollaborationDatabase) {}

  saveDraft(input: unknown, expectedVersion: number | null): WorkflowDefinitionV2Record {
    const definition = WorkflowDefinitionV2Schema.parse(input)
    if (definition.lifecycle !== 'draft') {
      throw new Error('workflow_draft_required')
    }
    return withImmediateTransaction(this.db, () => {
      const current = this.get(definition.workflowId)
      if (
        (current?.definition.version ?? null) !== expectedVersion ||
        definition.version !== (expectedVersion ?? 0) + 1
      ) {
        throw new Error('workflow_definition_conflict')
      }
      this.db
        .prepare(`INSERT INTO workflow_definition_drafts
        (workflow_id, version, definition_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(workflow_id) DO UPDATE SET version=excluded.version, definition_json=excluded.definition_json,
          updated_at=excluded.updated_at`)
        .run(
          definition.workflowId,
          definition.version,
          JSON.stringify(definition),
          definition.createdAt,
          definition.updatedAt
        )
      return { definition }
    })
  }

  publishDraft(input: unknown, expectedVersion: number): WorkflowDefinitionV2Record {
    const record = WorkflowDefinitionV2RecordSchema.parse(input)
    const { definition, planHash, publishedAt } = record
    if (definition.lifecycle !== 'published' || !planHash || !publishedAt) {
      throw new Error('workflow_published_record_required')
    }
    return withImmediateTransaction(this.db, () => {
      const draft = this.getDraft(definition.workflowId)
      if (draft?.definition.version !== expectedVersion || definition.version !== expectedVersion) {
        throw new Error('workflow_definition_conflict')
      }
      this.db
        .prepare(`INSERT INTO workflow_definition_versions
        (workflow_id, version, definition_json, plan_hash, published_at) VALUES (?, ?, ?, ?, ?)`)
        .run(
          definition.workflowId,
          definition.version,
          JSON.stringify(definition),
          planHash,
          publishedAt
        )
      this.db
        .prepare('DELETE FROM workflow_definition_drafts WHERE workflow_id = ? AND version = ?')
        .run(definition.workflowId, expectedVersion)
      return record
    })
  }

  getDraft(workflowId: string): WorkflowDefinitionV2Record | null {
    const row = this.db
      .prepare(
        `SELECT workflow_id, version, definition_json, created_at, updated_at
           FROM workflow_definition_drafts WHERE workflow_id = ?`
      )
      .get(workflowId) as DraftRow | undefined
    return row ? { definition: parseDraft(row) } : null
  }

  getPublished(workflowId: string, version?: number): WorkflowDefinitionV2Record | null {
    const row =
      version === undefined
        ? (this.db
            .prepare(
              `SELECT workflow_id, version, definition_json, plan_hash, published_at
               FROM workflow_definition_versions
              WHERE workflow_id = ? ORDER BY version DESC LIMIT 1`
            )
            .get(workflowId) as PublishedRow | undefined)
        : (this.db
            .prepare(
              `SELECT workflow_id, version, definition_json, plan_hash, published_at
               FROM workflow_definition_versions
              WHERE workflow_id = ? AND version = ?`
            )
            .get(workflowId, version) as PublishedRow | undefined)
    return row ? parsePublished(row) : null
  }

  get(workflowId: string, version?: number): WorkflowDefinitionV2Record | null {
    if (version !== undefined) {
      return this.getPublished(workflowId, version)
    }
    return this.getDraft(workflowId) ?? this.getPublished(workflowId)
  }

  list(): WorkflowDefinitionV2Summary[] {
    const ids = this.db
      .prepare(
        `SELECT workflow_id FROM workflow_definition_drafts
         UNION
         SELECT workflow_id FROM workflow_definition_versions
         ORDER BY workflow_id`
      )
      .all() as WorkflowIdRow[]
    return ids.map(({ workflow_id: workflowId }) => this.summary(workflowId))
  }

  private summary(workflowId: string): WorkflowDefinitionV2Summary {
    const draft = this.findDraft(workflowId)
    const publishedRows = this.db
      .prepare(
        `SELECT workflow_id, version, definition_json, plan_hash, published_at
           FROM workflow_definition_versions
          WHERE workflow_id = ? ORDER BY version ASC`
      )
      .all(workflowId) as PublishedRow[]
    const published = publishedRows.map(parsePublished)
    const latest = published.at(-1)
    const title = draft?.definition.title ?? latest?.definition.title
    const updatedAt = draft?.definition.updatedAt ?? latest?.definition.updatedAt
    if (!title || !updatedAt) {
      throw new Error('workflow_definition_summary_incomplete')
    }
    return WorkflowDefinitionV2SummarySchema.parse({
      workflowId,
      title,
      lifecycle: draft ? 'draft' : 'published',
      ...(draft ? { draftVersion: draft.definition.version } : {}),
      ...(latest ? { latestPublishedVersion: latest.definition.version } : {}),
      publishedVersions: published.map((entry) => entry.definition.version).slice(-500),
      updatedAt
    })
  }

  private findDraft(
    workflowId: string
  ): { version: number; definition: WorkflowDefinitionV2 } | null {
    const row = this.db
      .prepare(
        `SELECT workflow_id, version, definition_json, created_at, updated_at
           FROM workflow_definition_drafts WHERE workflow_id = ?`
      )
      .get(workflowId) as DraftRow | undefined
    return row ? { version: row.version, definition: parseDraft(row) } : null
  }
}
