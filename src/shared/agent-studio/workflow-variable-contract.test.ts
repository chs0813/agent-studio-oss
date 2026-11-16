import { describe, expect, it } from 'vitest'

import {
  validateWorkflowInputAgainstSchema,
  workflowInputFieldsFromSchema
} from './workflow-variable-contract'

describe('workflow variable contract', () => {
  const fields = [
    { name: 'topic', type: 'text' as const, required: true },
    { name: 'limit', type: 'number' as const, required: false },
    { name: 'enabled', type: 'boolean' as const, required: true }
  ]

  const schema = {
    type: 'object',
    properties: {
      topic: { type: 'string' },
      limit: { type: 'number' },
      enabled: { type: 'boolean' }
    },
    required: ['topic', 'enabled']
  }

  it('reads a retained typed input schema without losing required fields', () => {
    expect(workflowInputFieldsFromSchema(schema)).toEqual(fields)
  })

  it('rechecks persisted input types at the runtime boundary', () => {
    expect(() => validateWorkflowInputAgainstSchema(schema, { topic: 4, enabled: true })).toThrow(
      'workflow_input_topic_type_invalid'
    )
    expect(() =>
      validateWorkflowInputAgainstSchema(schema, { topic: 'Orca', enabled: true })
    ).not.toThrow()
  })
})
