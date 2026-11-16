import {
  WorkflowDefinitionV2RecordSchema,
  WorkflowDefinitionV2Schema,
  type WorkflowDefinitionV2,
  type WorkflowDefinitionV2Record
} from '../../shared/agent-studio/workflow-v2-types'

export type DraftRow = {
  workflow_id: string
  version: number
  definition_json: string
  created_at: string
  updated_at: string
}

export type PublishedRow = {
  workflow_id: string
  version: number
  definition_json: string
  plan_hash: string
  published_at: string
}

export function parseDraft(row: DraftRow): WorkflowDefinitionV2 {
  const definition = WorkflowDefinitionV2Schema.parse(JSON.parse(row.definition_json))
  if (definition.lifecycle !== 'draft' || definition.version !== row.version) {
    throw new Error('workflow_definition_draft_corrupt')
  }
  return definition
}

export function parsePublished(row: PublishedRow): WorkflowDefinitionV2Record {
  const definition = WorkflowDefinitionV2Schema.parse(JSON.parse(row.definition_json))
  if (definition.lifecycle !== 'published' || definition.version !== row.version) {
    throw new Error('workflow_definition_version_corrupt')
  }
  return WorkflowDefinitionV2RecordSchema.parse({
    definition,
    planHash: row.plan_hash,
    publishedAt: row.published_at
  })
}
