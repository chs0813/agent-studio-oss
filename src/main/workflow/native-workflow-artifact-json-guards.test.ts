import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { materializeNativeWorkflowStructuredOutput } from './native-workflow-structured-output'

const directories: string[] = []
afterEach(() =>
  directories.splice(0).forEach((path) => rmSync(path, { recursive: true, force: true }))
)

function fixture(value: unknown, schema: Record<string, unknown>, agent = 'codex') {
  const cwd = mkdtempSync(join(tmpdir(), 'studio-artifact-json-guards-'))
  directories.push(cwd)
  const body = JSON.stringify(value)
  writeFileSync(join(cwd, 'data.json'), body)
  return {
    workflowRunId: 'run',
    nodeId: 'node',
    providerBinding: { agent, sessionId: 'session', cwd },
    output: { mode: 'structured' as const, source: 'artifact_json' as const, schema },
    resultRef: {
      schemaVersion: 1 as const,
      kind: 'provider_message' as const,
      refId: 'result',
      scope: { kind: 'system' as const, id: 'session' },
      provider: agent,
      sessionId: 'session',
      messageId: 'final'
    },
    message: {
      id: 'final',
      role: 'assistant' as const,
      timestamp: 1,
      source: 'transcript' as const,
      blocks: [
        {
          type: 'text' as const,
          text: JSON.stringify({
            schemaVersion: 1,
            artifactPath: 'data.json',
            sha256: `sha256:${createHash('sha256').update(body).digest('hex')}`
          })
        }
      ]
    }
  }
}

it('retains the source artifact even when the JSON schema declares no path field', () => {
  const input = fixture({ summary: 'exact' }, { type: 'object', required: ['summary'] })
  const output = materializeNativeWorkflowStructuredOutput(input)
  expect(output.valueRefs[0]?.value).toEqual({ summary: 'exact' })
  expect(output.artifactPath).toBeNull()
  expect(output.artifactPaths).toEqual(['data.json'])
  expect(output.capturedArtifactRefs).toHaveLength(1)
})

it('captures additional declared files once and rejects an incomplete file set', () => {
  const input = fixture(
    { artifactPaths: ['data.json', 'proof.txt', 'proof.txt'] },
    { type: 'object', 'x-agent-studio-artifact-paths-field': 'artifactPaths' }
  )
  expect(() => materializeNativeWorkflowStructuredOutput(input)).toThrow(
    'workflow_declared_artifact_unavailable'
  )
  writeFileSync(join(input.providerBinding.cwd, 'proof.txt'), 'proof')
  const output = materializeNativeWorkflowStructuredOutput(input)
  expect(output.artifactPaths).toEqual(['data.json', 'proof.txt'])
  expect(output.capturedArtifactRefs?.map((reference) => reference.byteLength)).toEqual([
    Buffer.byteLength(JSON.stringify({ artifactPaths: ['data.json', 'proof.txt', 'proof.txt'] })),
    5
  ])
})

it.each([null, { artifactPath: '' }, { artifactPath: 3 }])(
  'rejects invalid single artifact declarations %j',
  (value) => {
    const input = fixture(value, { 'x-agent-studio-artifact-path-field': 'artifactPath' })
    expect(() => materializeNativeWorkflowStructuredOutput(input)).toThrow(
      'workflow_declared_artifact_path_missing'
    )
  }
)

it.each([null, { artifactPaths: [] }, { artifactPaths: [''] }])(
  'rejects invalid artifact batches %j',
  (value) => {
    const input = fixture(value, { 'x-agent-studio-artifact-paths-field': 'artifactPaths' })
    expect(() => materializeNativeWorkflowStructuredOutput(input)).toThrow(
      'workflow_declared_artifact_paths_missing'
    )
  }
)

it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode', 'workbuddy'])(
  'captures all 19 paper deliverables through the shared reader for %s',
  (agent) => {
    const names = Array.from({ length: 19 }, (_, index) => `slide-${index}.txt`)
    const input = fixture(
      { artifactPaths: names },
      { 'x-agent-studio-artifact-paths-field': 'artifactPaths' },
      agent
    )
    for (const name of names) {
      writeFileSync(join(input.providerBinding.cwd, name), name)
    }
    const output = materializeNativeWorkflowStructuredOutput(input)
    expect(output.artifactPaths).toEqual(['data.json', ...names])
    expect(output.capturedArtifactRefs).toHaveLength(20)
    expect(output.capturedArtifactRefs?.slice(1).map((reference) => reference.byteLength)).toEqual(
      names.map((name) => Buffer.byteLength(name))
    )
  }
)

it('keeps oversized artifact batches bounded before reading files', () => {
  const input = fixture(
    { artifactPaths: Array.from({ length: 65 }, (_, index) => `missing-${index}.png`) },
    { 'x-agent-studio-artifact-paths-field': 'artifactPaths' }
  )
  expect(() => materializeNativeWorkflowStructuredOutput(input)).toThrow(
    'workflow_declared_artifact_paths_missing'
  )
})

it('requires a textual original final and leaves ordinary replies unmaterialized', () => {
  const input = fixture({}, {})
  input.message.blocks = []
  expect(() => materializeNativeWorkflowStructuredOutput(input)).toThrow(
    'workflow_structured_output_not_text'
  )
  expect(
    materializeNativeWorkflowStructuredOutput({ ...input, output: { mode: 'reply_ref' } })
  ).toEqual({ valueRefs: [], artifactPath: null, artifactPaths: [] })
})
