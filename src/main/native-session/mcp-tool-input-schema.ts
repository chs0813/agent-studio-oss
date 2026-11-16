import { isDeepStrictEqual } from 'node:util'

type JsonSchema = Record<string, unknown>

const isSchema = (value: unknown): value is JsonSchema =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * MCP requires a tool's input schema to be one `type: "object"`. Claude Code drops a server's
 * whole tool list when any tool advertises a top-level union, which hid every Studio tool behind
 * one Easel tool. A union of object variants is advertised as one object holding every variant's
 * fields; the tool still validates its arguments against the exact variants when called.
 */
export function mcpToolInputSchema(schema: JsonSchema): JsonSchema {
  if (schema.type === 'object') {
    return schema
  }
  const variants = schema.anyOf ?? schema.oneOf
  if (!Array.isArray(variants) || !variants.every(isSchema)) {
    return { type: 'object' }
  }
  const objects = variants.map(mcpToolInputSchema)
  const properties: Record<string, unknown[]> = {}
  for (const variant of objects) {
    const fields = isSchema(variant.properties) ? variant.properties : {}
    for (const [name, field] of Object.entries(fields)) {
      const seen = (properties[name] ??= [])
      if (!seen.some((entry) => isDeepStrictEqual(entry, field))) {
        seen.push(field)
      }
    }
  }
  const required = objects
    .map((variant) => (Array.isArray(variant.required) ? variant.required : []))
    .reduce<unknown[]>(
      (shared, next, index) => (index === 0 ? next : shared.filter((name) => next.includes(name))),
      []
    )
  return {
    type: 'object',
    ...(typeof schema.description === 'string' ? { description: schema.description } : {}),
    properties: Object.fromEntries(
      Object.entries(properties).map(([name, fields]) => [
        name,
        fields.length === 1 ? fields[0] : { anyOf: fields }
      ])
    ),
    ...(required.length > 0 ? { required } : {})
  }
}
