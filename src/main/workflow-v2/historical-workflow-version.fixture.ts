import { isDeepStrictEqual } from 'node:util'
import {
  WorkflowDefinitionV2Schema,
  WorkflowDefinitionV2RecordSchema,
  type WorkflowDefinitionV2Record
} from '../../shared/agent-studio/workflow-v2-types'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { WorkflowCompiler } from './workflow-v2-compiler'

/** Test/canary snapshots only; never registered with the production execution host. */
export class HistoricalWorkflowRepository extends CollaborationKernelRepository {
  seedHistoricalDraft(input: unknown): WorkflowDefinitionV2Record {
    const definition = WorkflowDefinitionV2Schema.parse(input)
    if (definition.lifecycle !== 'draft') {
      throw new Error('fixture_historical_draft_required')
    }
    this.db
      .prepare(
        `INSERT INTO workflow_definition_drafts
       (workflow_id, version, definition_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`
      )
      .run(
        definition.workflowId,
        definition.version,
        JSON.stringify(definition),
        definition.createdAt,
        definition.updatedAt
      )
    return { definition }
  }

  seedHistoricalPublished(input: unknown): WorkflowDefinitionV2Record {
    const record = WorkflowDefinitionV2RecordSchema.parse(input)
    const { definition, planHash, publishedAt } = record
    if (definition.lifecycle !== 'published' || !planHash || !publishedAt) {
      throw new Error('fixture_historical_published_required')
    }
    const existing = this.getPublishedWorkflowDefinition(definition.workflowId, definition.version)
    if (existing) {
      if (!isDeepStrictEqual(existing, record)) {
        throw new Error('fixture_historical_version_conflict')
      }
      return existing
    }
    this.db
      .prepare(
        `INSERT INTO workflow_definition_versions
       (workflow_id, version, definition_json, plan_hash, published_at) VALUES (?, ?, ?, ?, ?)`
      )
      .run(
        definition.workflowId,
        definition.version,
        JSON.stringify(definition),
        planHash,
        publishedAt
      )
    this.db
      .prepare('DELETE FROM workflow_definition_drafts WHERE workflow_id = ? AND version = ?')
      .run(definition.workflowId, definition.version)
    return record
  }
}

/** Test/canary setup only: seed a historical version without restoring a production authoring API. */
export function seedHistoricalWorkflowVersion(input: {
  repository: HistoricalWorkflowRepository
  compiler: WorkflowCompiler
  definition: unknown
  publishedAt?: string
}): WorkflowDefinitionV2Record {
  const definition = WorkflowDefinitionV2Schema.parse(input.definition)
  const plan = input.compiler.compile(definition)
  return input.repository.seedHistoricalPublished({
    definition: { ...definition, lifecycle: 'published' },
    planHash: plan.planHash,
    publishedAt: input.publishedAt ?? definition.updatedAt
  })
}
