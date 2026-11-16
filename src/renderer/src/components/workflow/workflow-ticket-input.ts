import {
  JsonValueSchema,
  type JsonSchemaObject,
  type JsonValue
} from '../../../../shared/agent-studio/workflow-v2-types'
import {
  validateWorkflowInputAgainstSchema,
  workflowInputFieldsFromSchema
} from '../../../../shared/agent-studio/workflow-variable-contract'

export function parseWorkflowTicketInput(
  schema: JsonSchemaObject,
  values: Readonly<Record<string, string>>
): JsonValue | undefined {
  const input: Record<string, JsonValue> = {}
  for (const field of workflowInputFieldsFromSchema(schema)) {
    const value = values[field.name]
    if (value === undefined || value === '') {
      continue
    }
    input[field.name] =
      field.type === 'text'
        ? value
        : field.type === 'number'
          ? Number(value)
          : JsonValueSchema.parse(JSON.parse(value))
  }
  const result = Object.keys(input).length ? input : undefined
  validateWorkflowInputAgainstSchema(schema, result)
  return result
}
