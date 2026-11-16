import { describe, expect, it } from 'vitest'
import { materializeNativeWorkflowStructuredOutput } from './native-workflow-structured-output'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import { parseNativeWorkflowArtifactJsonEnvelope } from './native-workflow-artifact-json-output'

function parse(text: string, provider = 'grok') {
  const message: NativeChatMessage = {
    id: 'native-final',
    role: 'assistant',
    source: 'transcript',
    timestamp: 1,
    blocks: [{ type: 'text', text }]
  }
  return materializeNativeWorkflowStructuredOutput({
    workflowRunId: 'run',
    nodeId: 'reviewer',
    message,
    output: {
      mode: 'structured',
      schema: {
        type: 'object',
        required: ['decision'],
        properties: { decision: { type: 'string', enum: ['accept', 'rework'] } }
      }
    },
    resultRef: {
      schemaVersion: 1,
      kind: 'provider_message',
      refId: 'native-result',
      scope: { kind: 'task', id: 'native-attempt' },
      provider,
      sessionId: 'session',
      messageId: message.id
    }
  })
}

describe('one complete native JSON reply wrapper', () => {
  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'])(
    'preserves the native result identity for the %s parser input',
    (provider) => {
      const output = parse('Verified files.\n```json\n{"decision":"accept"}\n```', provider)
      expect(output.valueRefs[0]?.value).toEqual({ decision: 'accept' })
      expect(output.valueRefs[0]?.refId).toBe(
        parse('{"decision":"accept"}', provider).valueRefs[0]?.refId
      )
    }
  )
  it.each([
    '```json\n{"decision":"rework"}\n```',
    ' \r\n```\r\n{"decision":"rework"}\r\n```\r\n ',
    'Here is the result:\n```json\n{"decision":"rework"}\n```',
    '```json\n{"decision":"rework"}\n```\nextra explanation',
    'Verified all files.\n\n| Requirement | Result |\n|---|---|\n| Chinese names | Passed |\n\n```json\n{"decision":"rework"}\n```'
  ])('accepts an exact single JSON block while retaining the original final reference', (text) => {
    const output = parse(text)
    expect(output.valueRefs[0]?.value).toEqual({ decision: 'rework' })
    expect(output.capturedArtifactRefs).toBeUndefined()
  })
  it.each([
    '{}\n```json\n{"decision":"rework"}\n```',
    '```json\n{"decision":"rework"}\n```\n```json\n{}\n```',
    '```javascript\n{"decision":"rework"}\n```',
    '```json\n{"decision":"rework"}',
    '````json\n{"decision":"rework"}\n````',
    '```json\n{"decision":"rework"}{}\n```'
  ])('refuses ambiguous or incomplete replies %s', (text) => {
    expect(() => parse(text)).toThrow('workflow_structured_output_invalid')
  })
  it('never supplies a missing decision or changes a type-invalid verdict', () => {
    expect(() => parse('```json\n{"reasons":["missing"]}\n```')).toThrow(
      'workflow_structured_output_schema_required'
    )
    expect(() => parse('```json\n{"decision":3}\n```')).toThrow(
      'workflow_structured_output_schema_mismatch'
    )
  })
})

describe('explicit artifact pointer annotation compatibility', () => {
  const pointer = JSON.stringify({
    schemaVersion: 1,
    artifactPath: 'report.json',
    sha256: `sha256:${'a'.repeat(64)}`
  })
  it('keeps existing whole-message pointer wrappers compatible', () => {
    expect(parseNativeWorkflowArtifactJsonEnvelope(`\`\`\`json\n${pointer}\n\`\`\``)).toEqual(
      JSON.parse(pointer)
    )
  })
  it.each(['\n', '\r\n'])(
    'accepts one labelled JSON pointer with annotations and %j newlines',
    (newline) => {
      const raw = [
        'File is valid. Final response:',
        '',
        '```json',
        pointer,
        '```',
        '',
        'Saved.'
      ].join(newline)
      expect(parseNativeWorkflowArtifactJsonEnvelope(raw)).toEqual(JSON.parse(pointer))
    }
  )
  it.each([
    `Final: ${pointer}`,
    `Other pointer: {}\n\`\`\`json\n${pointer}\n\`\`\``,
    `Final:\n\`\`\`json\n${pointer}\n\`\`\`\n\`\`\`json\n${pointer}\n\`\`\``,
    `\`\`\`text\nnotes\n\`\`\`\n\`\`\`json\n${pointer}\n\`\`\``,
    `Final:\n\`\`\`javascript\n${pointer}\n\`\`\``,
    `Final:\n\`\`\`json\n${pointer}`,
    `Final:\n\`\`\`json\n${pointer}{}\n\`\`\``,
    `Final:\n\`\`\`json\n{"schemaVersion":1,"artifactPath":"report.json"}\n\`\`\``,
    `Final:\n\`\`\`json\n{"schemaVersion":1,"artifactPath":"report.json","sha256":"sha256:a"}\n\`\`\``
  ])('rejects ambiguous or invalid pointer %s', (raw) => {
    expect(() => parseNativeWorkflowArtifactJsonEnvelope(raw)).toThrow(
      'workflow_artifact_json_envelope_invalid'
    )
  })
})
