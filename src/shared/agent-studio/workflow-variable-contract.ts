import { z } from 'zod'

import type { JsonSchemaObject, JsonValue } from './workflow-v2-types'

const variableName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_-]{0,79}$/)

type WorkflowVariableType = 'text' | 'number' | 'boolean' | 'object' | 'array'
type WorkflowInputField = Readonly<{
  name: string
  type: WorkflowVariableType
  required: boolean
}>

export function validateWorkflowInputAgainstSchema(
  schema: JsonSchemaObject,
  input: JsonValue | undefined
): void {
  const fields = workflowInputFieldsFromSchema(schema)
  if (fields.length === 0) {
    return
  }
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new Error('workflow_input_object_required')
  }
  for (const field of fields) {
    const value = input[field.name]
    if (value === undefined) {
      if (field.required) {
        throw new Error(`workflow_input_${field.name}_required`)
      }
      continue
    }
    const valid =
      (field.type === 'text' && typeof value === 'string') ||
      (field.type === 'number' && typeof value === 'number' && Number.isFinite(value)) ||
      (field.type === 'boolean' && typeof value === 'boolean') ||
      (field.type === 'object' &&
        typeof value === 'object' &&
        value !== null &&
        !Array.isArray(value)) ||
      (field.type === 'array' && Array.isArray(value))
    if (!valid) {
      throw new Error(`workflow_input_${field.name}_type_invalid`)
    }
  }
}

export function workflowInputFieldsFromSchema(
  schema: JsonSchemaObject
): readonly WorkflowInputField[] {
  const properties = schema.properties
  if (typeof properties !== 'object' || properties === null || Array.isArray(properties)) {
    return []
  }
  const required = new Set(
    Array.isArray(schema.required)
      ? schema.required.filter((value): value is string => typeof value === 'string')
      : []
  )
  const fields: WorkflowInputField[] = []
  for (const [name, rawSchema] of Object.entries(properties)) {
    if (typeof rawSchema !== 'object' || rawSchema === null || Array.isArray(rawSchema)) {
      continue
    }
    const type = rawSchema.type
    const mappedType =
      type === 'string'
        ? 'text'
        : type === 'number' || type === 'integer'
          ? 'number'
          : type === 'boolean'
            ? 'boolean'
            : type === 'array'
              ? 'array'
              : type === 'object'
                ? 'object'
                : null
    if (mappedType && variableName.safeParse(name).success) {
      fields.push({ name, type: mappedType, required: required.has(name) })
    }
  }
  return fields
}
