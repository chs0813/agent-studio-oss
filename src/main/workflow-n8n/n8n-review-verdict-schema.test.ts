import { describe, expect, it } from 'vitest'
import { buildN8nReviewTaskDefinition } from './n8n-review-task-definition'
import { parseStructuredOutput } from '../workflow/workflow-data-plane-utils'
import { WorkflowReviewVerdictSchema } from '../../shared/agent-studio/workflow-review-verdict'

const definition = buildN8nReviewTaskDefinition({
  workflowId: 'verdict-contract',
  title: 'Review contract',
  prompt: 'Write a draft',
  reviewCriteria: 'Review the exact draft',
  executor: { id: 'executor', workspaceId: 'workspace' },
  reviewer: { id: 'reviewer', workspaceId: 'workspace' }
})
const schema = definition.nodes.find((node) => node.id === 'reviewer')?.task?.output?.schema
const draft = { title: 'Draft', body: 'Incomplete tabs', artifactPath: 'draft.json' }

describe('n8n review output matches the canonical verdict contract', () => {
  it.each(['Add tab handling', ['Add tab handling', 'Add tab tests']])(
    'accepts the existing string or list corrections without rewriting the verdict',
    (reasons) => {
      const verdict = { decision: 'rework', receivedDraft: draft, reasons }
      const output = parseStructuredOutput(JSON.stringify(verdict), schema)
      expect(output).toEqual(verdict)
      expect(WorkflowReviewVerdictSchema.parse(output).reasons).toEqual(reasons)
    }
  )
  it.each([3, {}, ['Add tab handling', 3]])('refuses invalid correction types', (reasons) => {
    expect(() =>
      parseStructuredOutput(
        JSON.stringify({ decision: 'rework', receivedDraft: draft, reasons }),
        schema
      )
    ).toThrow('workflow_structured_output_schema_mismatch')
  })
})
