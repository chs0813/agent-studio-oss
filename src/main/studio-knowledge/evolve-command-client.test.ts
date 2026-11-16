import { sourceEntry, sourceMetadata } from './studio-knowledge-read.fixture'
import { describe, expect, it } from 'vitest'
import type { ProcessSpec, ProcessResult } from '../../shared/child-process/run-process'
import { EvolveCommandClient } from './evolve-command-client'

const result = (stdout: string, patch: Partial<ProcessResult> = {}): ProcessResult => ({
  code: 0,
  signal: null,
  stdout,
  stderr: '',
  timedOut: false,
  ...patch
})
const success = JSON.stringify({
  schema_version: 'evolve-api.v1',
  ok: true,
  result: { items: [], cursor: null, stale_ids: [] }
})

describe('Evolve published CLI data interface', () => {
  it('reads exact original sources through the public ID selector without private Python imports', async () => {
    const commands: ProcessSpec[] = []
    const client = new EvolveCommandClient({
      run: async (spec) => {
        commands.push(spec)
        return result(
          JSON.stringify({
            schema_version: 'evolve-api.v1',
            ok: true,
            result: { items: [sourceEntry], cursor: null }
          })
        )
      }
    })
    expect(await client.detail({ knowledgeId: sourceMetadata.id })).toEqual({
      ok: true,
      detail: {
        knowledgeId: sourceMetadata.id,
        sourceRevision: sourceEntry.source_revision,
        snapshot: { metadata: sourceMetadata, body: sourceEntry.body }
      }
    })
    expect(commands[0].args).toEqual(['-m', 'evolve', 'knowledge_list'])
    expect(JSON.parse(commands[0].input ?? '')).toEqual({
      filters: { id: sourceMetadata.id },
      limit: 1
    })
    await expect(client.detail({ knowledgeId: '../outside' })).rejects.toThrow()
    expect(commands).toHaveLength(1)
  })
  it('rejects absent, index-only, mismatched or corrupt exact sources without list fallback', async () => {
    for (const items of [
      [],
      [{ ...sourceEntry, source_metadata: undefined }],
      [{ ...sourceEntry, source_revision: 'bad' }],
      [
        {
          ...sourceEntry,
          id: 'k-1111111111111111',
          source_metadata: { ...sourceMetadata, id: 'k-1111111111111111' }
        }
      ]
    ]) {
      const client = new EvolveCommandClient({
        run: async () =>
          result(
            JSON.stringify({
              schema_version: 'evolve-api.v1',
              ok: true,
              result: { items, cursor: null }
            })
          )
      })
      expect(await client.detail({ knowledgeId: sourceMetadata.id })).toEqual({
        ok: false,
        error: { code: 'invalid' }
      })
    }
    const unavailable = new EvolveCommandClient({
      run: async () =>
        result(
          JSON.stringify({ schema_version: 'evolve-api.v1', ok: false, error: { code: 'invalid' } })
        )
    })
    expect(await unavailable.detail({ knowledgeId: sourceMetadata.id })).toEqual({
      ok: false,
      error: { code: 'invalid' }
    })
  })
  it('never mixes the exact ID selector with index filters or pagination', () => {
    const client = new EvolveCommandClient()
    for (const input of [
      { filters: { id: sourceMetadata.id, status: 'active' }, limit: 1 },
      { filters: { id: sourceMetadata.id }, limit: 2 },
      { filters: { id: sourceMetadata.id }, limit: 1, query: 'summary' },
      { filters: { id: sourceMetadata.id }, limit: 1, cursor: 'next' }
    ]) {
      expect(() => client.knowledgeList(input)).toThrow()
    }
  })
  it('uses bounded short-lived processes with JSON stdin and fixed verbs, without a shell', async () => {
    const commands: ProcessSpec[] = []
    const client = new EvolveCommandClient({
      runtimeRoot: '/test/runtime',
      python: 'python-test',
      run: async (spec) => {
        commands.push(spec)
        return result(success)
      }
    })
    expect((await client.knowledgeList({ filters: { status: 'active' }, limit: 20 })).ok).toBe(true)
    expect(commands[0]).toMatchObject({
      program: 'python-test',
      cwd: '/test/runtime',
      args: ['-m', 'evolve', 'knowledge_list'],
      input: JSON.stringify({ filters: { status: 'active' }, limit: 20 }),
      timeoutMs: 10_000,
      maxOutputBytes: 1_048_576
    })
  })
  it('keeps reviewed writes separate and forwards upstream approval authority without inventing it', async () => {
    const commands: ProcessSpec[] = []
    const client = new EvolveCommandClient({
      run: async (spec) => {
        commands.push(spec)
        return result(
          JSON.stringify({
            schema_version: 'evolve-api.v1',
            ok: false,
            error: { code: 'invalid' }
          }),
          { code: 2 }
        )
      }
    })
    expect(
      await client.applyReviewedStatus({
        knowledge_id: 'k-id',
        status: 'active',
        approval_ref: 'review#k-id',
        decided_by: 'user'
      })
    ).toEqual({ schema_version: 'evolve-api.v1', ok: false, error: { code: 'invalid' } })
    expect(commands[0]?.args).toEqual(['-m', 'evolve', 'set_status'])
    expect(JSON.parse(commands[0]?.input ?? '{}')).toEqual({
      knowledge_id: 'k-id',
      status: 'active',
      approval_ref: 'review#k-id',
      decided_by: 'user'
    })
  })
  it('rejects invalid/extra request fields before spawning', async () => {
    let calls = 0
    const client = new EvolveCommandClient({
      run: async () => {
        calls++
        return result(success)
      }
    })
    expect(() => client.knowledgeList({ filters: {}, limit: 0 })).toThrow()
    expect(() => client.stats({ window: '24h', unexpected: 'data' })).toThrow()
    expect(calls).toBe(0)
  })
  it.each([
    [result(''), 'empty'],
    [result('{'), 'invalid'],
    [result(JSON.stringify({ schema_version: 'other', ok: true, result: {} })), 'invalid'],
    [result(success, { timedOut: true, code: null }), 'timeout'],
    [result(success, { outputTruncated: true }), 'invalid'],
    [result(success, { code: 1 }), 'unavailable']
  ])('classifies CLI errors without forwarding stderr', async (response, code) => {
    const client = new EvolveCommandClient({ run: async () => response })
    expect(await client.stats()).toEqual({
      schema_version: 'evolve-api.v1',
      ok: false,
      error: { code }
    })
  })
})

it('validates conclusion forwarding verbs and rejects oversized JSON before spawning', async () => {
  const commands: ProcessSpec[] = []
  const client = new EvolveCommandClient({
    run: async (spec) => {
      commands.push(spec)
      return result(success)
    }
  })
  await client.ingest({
    path: '/workspace/outputs/report.md',
    note: 'Studio ticket ticket-1',
    topics: ['平台政策']
  })
  await client.recordConclusion({
    kind: 'method',
    summary: 'A verified conclusion',
    task_id: 'ticket-1'
  })
  expect(commands.map((command) => command.args)).toEqual([
    ['-m', 'evolve', 'ingest'],
    ['-m', 'evolve', 'record']
  ])
  expect(
    await client.recordConclusion({
      kind: 'lesson',
      summary: 'x'.repeat(70_000),
      task_id: 'ticket-1'
    })
  ).toEqual({ schema_version: 'evolve-api.v1', ok: false, error: { code: 'invalid' } })
  expect(commands).toHaveLength(2)
})
