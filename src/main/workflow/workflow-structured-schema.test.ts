import { expect, it } from 'vitest'
import { parseStructuredOutput } from './workflow-data-plane-utils'

it('enforces constant and enum values structurally for every shared structured consumer', () => {
  const schema = {
    type: 'object',
    properties: {
      status: { enum: ['completed'] },
      version: { const: { revision: 2, tags: ['checked'] } }
    }
  }
  const report = { status: 'completed', version: { tags: ['checked'], revision: 2 } }
  expect(parseStructuredOutput(JSON.stringify(report), schema)).toEqual(report)
  for (const invalid of [
    { ...report, status: 'blocked' },
    { ...report, version: { revision: 1, tags: ['checked'] } },
    { ...report, version: { revision: 2, tags: ['unverified'] } }
  ]) {
    expect(() => parseStructuredOutput(JSON.stringify(invalid), schema)).toThrow('schema_mismatch')
  }
})

it('enforces nonempty artifact lists and strings while counting Unicode code points', () => {
  expect(parseStructuredOutput('"😀"', { type: 'string', minLength: 1 })).toBe('😀')
  expect(() => parseStructuredOutput('"😀"', { type: 'string', minLength: 2 })).toThrow(
    'schema_mismatch'
  )
  expect(() => parseStructuredOutput('""', { type: 'string', minLength: 1 })).toThrow(
    'schema_mismatch'
  )
  expect(() => parseStructuredOutput('[]', { type: 'array', minItems: 1 })).toThrow(
    'schema_mismatch'
  )
  expect(parseStructuredOutput('["file"]', { type: 'array', minItems: 1 })).toEqual(['file'])
})
