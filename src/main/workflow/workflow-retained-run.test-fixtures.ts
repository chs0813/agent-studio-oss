import type { z } from 'zod'
import {
  WorkflowRunRecordSchema,
  type WorkflowDefinition,
  type WorkflowRunRecord
} from '../../shared/agent-studio/workflow-types'
const RetainedRunFixtureSchema = WorkflowRunRecordSchema.pick({
  definition: true,
  workflowRunId: true,
  correlationId: true,
  definitionVersion: true,
  executionPlanHash: true
})
type RetainedRunFixture = z.infer<typeof RetainedRunFixtureSchema>
export function createWorkflowRun(
  request: RetainedRunFixture,
  definition: WorkflowDefinition,
  updatedAt: string
): WorkflowRunRecord {
  return {
    schemaVersion: 1,
    workflowRunId: request.workflowRunId,
    correlationId: request.correlationId,
    ...(request.definitionVersion === undefined
      ? {}
      : { definitionVersion: request.definitionVersion }),
    ...(request.executionPlanHash === undefined
      ? {}
      : { executionPlanHash: request.executionPlanHash }),
    status: 'queued',
    definition,
    nodes: definition.nodes.map((node) => ({
      nodeId: node.id,
      kind: node.kind,
      status: 'queued' as const,
      attempts: 0,
      updatedAt
    })),
    updatedAt
  }
}
