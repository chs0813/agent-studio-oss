import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import {
  readArtifact,
  readInFlightExecutor
} from './native-workflow-review-canary-interrupt-support'

type BindingFixture = {
  nodeId: string
  nativeTaskId: string
  taskStatus: string
  provider?: string
}

/**
 * Why a real database in a temp directory: the read under test is a JOIN over the run's own schema,
 * and a stubbed query would not catch a column that silently maps to `undefined`.
 */
function bindingDirectory(nodes: BindingFixture[]): string {
  const directory = mkdtempSync(join(tmpdir(), 'review-canary-interrupt-'))
  const db = new DatabaseSync(join(directory, 'orchestration.sqlite'))
  // Why one statement per exec: a joined multi-line string would interleave ';' inside a column list.
  db.exec(
    'CREATE TABLE studio_workflow_execution_bindings (workflow_run_id TEXT NOT NULL, node_id TEXT NOT NULL, ' +
      'ordinal INTEGER NOT NULL, native_task_id TEXT NOT NULL, provider TEXT, provider_session_id TEXT)'
  )
  db.exec('CREATE TABLE tasks (id TEXT PRIMARY KEY, status TEXT NOT NULL)')
  const insert = 'INSERT INTO studio_workflow_execution_bindings '
  const columns =
    '(workflow_run_id, node_id, ordinal, native_task_id, provider, provider_session_id) '
  const bind = db.prepare(`${insert}${columns}VALUES (?, ?, ?, ?, ?, ?)`)
  const task = db.prepare('INSERT INTO tasks (id, status) VALUES (?, ?)')
  nodes.forEach((node, index) => {
    bind.run(
      'review-intent:fixture',
      node.nodeId,
      index + 1,
      node.nativeTaskId,
      node.provider ?? 'codex',
      `session-${node.nodeId}`
    )
    task.run(node.nativeTaskId, node.taskStatus)
  })
  db.close()
  return directory
}

describe('interrupt support reads', () => {
  it('reports the executor turn as in flight with camelCase fields', () => {
    const directory = bindingDirectory([
      { nodeId: 'executor', nativeTaskId: 'task_live', taskStatus: 'dispatched' }
    ])
    expect(readInFlightExecutor(directory)).toEqual({
      nodeId: 'executor',
      nativeTaskId: 'task_live',
      provider: 'codex',
      providerSessionId: 'session-executor',
      taskStatus: 'dispatched'
    })
  })

  it('ignores an executor whose task already settled', () => {
    const directory = bindingDirectory([
      { nodeId: 'executor', nativeTaskId: 'task_done', taskStatus: 'completed' }
    ])
    expect(readInFlightExecutor(directory)).toBeNull()
  })

  it('ignores a reviewer binding even while its task is dispatched', () => {
    const directory = bindingDirectory([
      { nodeId: 'reviewer', nativeTaskId: 'task_review', taskStatus: 'dispatched' }
    ])
    expect(readInFlightExecutor(directory)).toBeNull()
  })

  it('stays null while the run has not created its database', () => {
    expect(readInFlightExecutor(mkdtempSync(join(tmpdir(), 'review-canary-empty-')))).toBeNull()
  })

  it('hashes the draft bytes an interrupted turn may already have written', () => {
    const directory = mkdtempSync(join(tmpdir(), 'review-canary-artifact-'))
    writeFileSync(join(directory, 'review-draft.json'), '{"title":"draft"}')
    expect(readArtifact(directory)).toMatchObject({ bytes: 17 })
    expect(readArtifact(directory)?.sha256).toMatch(/^[0-9a-f]{64}$/)
  })

  it('reports no artifact before the turn has written one', () => {
    expect(readArtifact(mkdtempSync(join(tmpdir(), 'review-canary-noartifact-')))).toBeNull()
  })
})
