import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import { WorkflowTaskSpecSchema } from '../../shared/agent-studio/workflow-types'
import { materializeNativeWorkflowStructuredOutput } from './native-workflow-structured-output'
import { parseNativeWorkflowArtifactJsonEnvelope } from './native-workflow-artifact-json-output'

const directories: string[] = []
afterEach(() =>
  directories.splice(0).forEach((path) => rmSync(path, { recursive: true, force: true }))
)

function fixture(agent = 'codex') {
  const cwd = mkdtempSync(join(tmpdir(), 'studio-artifact-json-'))
  directories.push(cwd)
  const value = {
    title: 'Report',
    body: 'Exact long body\n'.repeat(500),
    artifactPath: 'draft.json'
  }
  const bytes = Buffer.from(JSON.stringify(value))
  writeFileSync(join(cwd, 'draft.json'), bytes)
  const envelope = {
    schemaVersion: 1,
    artifactPath: 'draft.json',
    sha256: `sha256:${createHash('sha256').update(bytes).digest('hex')}`
  }
  const message: NativeChatMessage = {
    id: 'original-final',
    role: 'assistant',
    timestamp: 1,
    source: 'transcript',
    blocks: [{ type: 'text', text: JSON.stringify(envelope) }]
  }
  const input = {
    workflowRunId: 'run',
    nodeId: 'producer',
    providerBinding: { agent, sessionId: 'session', cwd },
    output: {
      mode: 'structured' as const,
      source: 'artifact_json' as const,
      schema: {
        type: 'object',
        required: ['title', 'body', 'artifactPath'],
        properties: {
          title: { type: 'string' },
          body: { type: 'string' },
          artifactPath: { type: 'string' }
        },
        'x-agent-studio-artifact-path-field': 'artifactPath'
      }
    },
    message,
    resultRef: {
      schemaVersion: 1 as const,
      refId: 'original-message-ref',
      kind: 'provider_message' as const,
      scope: { kind: 'system' as const, id: `${agent}-session:session` },
      provider: agent,
      sessionId: 'session',
      messageId: 'original-final'
    }
  }
  function reply(patch: Record<string, unknown>) {
    message.blocks = [{ type: 'text', text: JSON.stringify({ ...envelope, ...patch }) }]
  }
  return { cwd, value, bytes, envelope, input, reply }
}

describe('explicit structured output from bound artifact JSON', () => {
  it('normalizes only the pointer version and requires an explicit version', () => {
    const f = fixture()
    expect(
      parseNativeWorkflowArtifactJsonEnvelope(JSON.stringify({ ...f.envelope, schemaVersion: '1' }))
    ).toEqual(f.envelope)
    const { schemaVersion: _version, ...unversioned } = f.envelope
    expect(() => parseNativeWorkflowArtifactJsonEnvelope(JSON.stringify(unversioned))).toThrow(
      'workflow_artifact_json_envelope_invalid'
    )
  })

  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'])(
    'accepts the exact version-one string alias without changing the original %s reply',
    (agent) => {
      const f = fixture(agent)
      f.reply({ schemaVersion: '1' })
      const originalBlocks = structuredClone(f.input.message.blocks)
      const output = materializeNativeWorkflowStructuredOutput(f.input)
      expect(output.valueRefs[0]?.value).toEqual(f.value)
      expect(output.capturedArtifactRefs?.[0]?.sha256).toBe(f.envelope.sha256)
      expect(f.input.message.blocks).toEqual(originalBlocks)
    }
  )

  it.each(['01', '1.0', '2', 2, true, null])(
    'rejects other version representations %j',
    (version) => {
      const f = fixture()
      f.reply({ schemaVersion: version })
      expect(() => materializeNativeWorkflowStructuredOutput(f.input)).toThrow(
        'workflow_artifact_json_envelope_invalid'
      )
    }
  )

  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'])(
    'reads a single explicit fenced artifact pointer with annotations for %s',
    (agent) => {
      const f = fixture(agent)
      const raw = `File is valid. Final response:\n\n\`\`\`json\n${JSON.stringify(f.envelope)}\n\`\`\``
      f.input.message.blocks = [{ type: 'text', text: raw }]
      expect(materializeNativeWorkflowStructuredOutput(f.input).valueRefs[0]?.value).toEqual(
        f.value
      )
      expect(f.input.message.blocks).toEqual([{ type: 'text', text: raw }])
    }
  )

  it('does not use an annotated pointer to find files outside the bound workspace', () => {
    const f = fixture('grok')
    f.input.message.blocks = [
      {
        type: 'text',
        text: `Final:\n\`\`\`json\n${JSON.stringify({ ...f.envelope, artifactPath: '../draft.json' })}\n\`\`\``
      }
    ]
    expect(() => materializeNativeWorkflowStructuredOutput(f.input)).toThrow(
      'workflow_artifact_json_unavailable'
    )
  })

  it('preserves quoted reviewer reasons from serialized file bytes without a report path field', () => {
    const f = fixture('grok')
    const verdict = {
      decision: 'rework',
      receivedDraft: { kind: 'workflow_report_sha256', sha256: `sha256:${'a'.repeat(64)}` },
      reasons: ['要求原文：解释 "独立浏览器"；具体缺陷：未解释网络出口\n修订建议：补齐边界']
    }
    const bytes = Buffer.from(JSON.stringify(verdict))
    writeFileSync(join(f.cwd, 'draft.json'), bytes)
    f.reply({ sha256: `sha256:${createHash('sha256').update(bytes).digest('hex')}` })
    const output = materializeNativeWorkflowStructuredOutput({
      ...f.input,
      output: {
        mode: 'structured',
        source: 'artifact_json',
        schema: {
          type: 'object',
          required: ['decision', 'receivedDraft', 'reasons'],
          properties: {
            decision: { type: 'string' },
            receivedDraft: { type: 'object', required: ['kind', 'sha256'] },
            reasons: { type: 'array', items: { type: 'string' } }
          }
        }
      }
    })
    expect(output.valueRefs[0]?.value).toEqual(verdict)
    expect(output.artifactPaths).toEqual(['draft.json'])
    expect(output.capturedArtifactRefs?.[0]?.byteLength).toBe(bytes.byteLength)
    expect(f.input.message.blocks).toEqual([
      {
        type: 'text',
        text: JSON.stringify({ ...f.envelope, sha256: output.capturedArtifactRefs?.[0]?.sha256 })
      }
    ])
  })

  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'])(
    'uses exact file bytes for %s without repeating the report in the final message',
    (agent) => {
      const f = fixture(agent)
      const output = materializeNativeWorkflowStructuredOutput(f.input)
      expect(output.valueRefs[0]?.value).toEqual(f.value)
      expect(output.artifactPaths).toEqual(['draft.json'])
      expect(output.capturedArtifactRefs).toMatchObject([
        {
          kind: 'studio_file',
          scope: { kind: 'system', id: `${agent}-session:session` },
          sha256: f.envelope.sha256,
          byteLength: f.bytes.byteLength
        }
      ])
    }
  )

  it('requires an explicit source and preserves default full-reply output', () => {
    const f = fixture()
    f.input.message.blocks = [{ type: 'text', text: JSON.stringify(f.value) }]
    const { source: _source, ...output } = f.input.output
    expect(
      materializeNativeWorkflowStructuredOutput({ ...f.input, output }).valueRefs[0]?.value
    ).toEqual(f.value)
    f.reply({})
    expect(() => materializeNativeWorkflowStructuredOutput({ ...f.input, output })).toThrow(
      'workflow_structured_output_schema_required'
    )
  })

  it.each([
    { sha256: `sha256:${'0'.repeat(64)}` },
    { schemaVersion: 2 },
    { body: 'do not fall back to this reply' }
  ])('rejects unverified envelopes %j', (patch) => {
    const f = fixture()
    f.reply(patch)
    expect(() => materializeNativeWorkflowStructuredOutput(f.input)).toThrow()
  })

  it.each(['../outside.json', '/absolute.json', 'missing.json'])(
    'rejects inaccessible path %s',
    (path) => {
      const f = fixture()
      f.reply({ artifactPath: path })
      expect(() => materializeNativeWorkflowStructuredOutput(f.input)).toThrow(
        'workflow_artifact_json_unavailable'
      )
    }
  )

  it('rejects a symlink escaping the bound root', () => {
    const f = fixture()
    const outside = fixture()
    symlinkSync(join(outside.cwd, 'draft.json'), join(f.cwd, 'escape.json'))
    f.reply({ artifactPath: 'escape.json' })
    expect(() => materializeNativeWorkflowStructuredOutput(f.input)).toThrow(
      'workflow_artifact_json_unavailable'
    )
  })

  it('rejects oversized files and an absent bound workspace', () => {
    const f = fixture()
    truncateSync(join(f.cwd, 'draft.json'), 16 * 1024 * 1024 + 1)
    expect(() => materializeNativeWorkflowStructuredOutput(f.input)).toThrow(
      'workflow_artifact_json_unavailable'
    )
    expect(() =>
      materializeNativeWorkflowStructuredOutput({ ...f.input, providerBinding: undefined })
    ).toThrow('workflow_artifact_json_binding_missing')
  })

  it('checks the frozen schema and forbids a different declared report path', () => {
    const f = fixture()
    function replace(value: unknown) {
      const bytes = Buffer.from(JSON.stringify(value))
      writeFileSync(join(f.cwd, 'draft.json'), bytes)
      f.reply({ sha256: `sha256:${createHash('sha256').update(bytes).digest('hex')}` })
    }
    replace({ ...f.value, body: 3 })
    expect(() => materializeNativeWorkflowStructuredOutput(f.input)).toThrow(
      'workflow_structured_output_schema_mismatch'
    )
    replace({ ...f.value, artifactPath: 'other.json' })
    expect(() => materializeNativeWorkflowStructuredOutput(f.input)).toThrow(
      'workflow_artifact_json_path_mismatch'
    )
  })

  it('keeps artifact JSON documents strict even when native replies allow a complete JSON fence', () => {
    const f = fixture()
    const bytes = Buffer.from(`\`\`\`json\n${JSON.stringify(f.value)}\n\`\`\``)
    writeFileSync(join(f.cwd, 'draft.json'), bytes)
    f.reply({ sha256: `sha256:${createHash('sha256').update(bytes).digest('hex')}` })
    expect(() => materializeNativeWorkflowStructuredOutput(f.input)).toThrow(
      'workflow_structured_output_invalid'
    )
  })
  it('allows the optional source only for structured output in the shared task contract', () => {
    const f = fixture()
    const task = {
      workspaceId: 'workspace',
      targetAgentId: 'agent',
      prompt: 'produce',
      output: f.input.output
    }
    expect(WorkflowTaskSpecSchema.parse(task).output?.source).toBe('artifact_json')
    expect(
      WorkflowTaskSpecSchema.safeParse({
        ...task,
        output: { mode: 'reply_ref', source: 'artifact_json' }
      }).success
    ).toBe(false)
  })
})
