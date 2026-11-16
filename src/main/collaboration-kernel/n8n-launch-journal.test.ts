import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import Database from '../sqlite/sync-database'
import { openCollaborationDatabase } from './collaboration-kernel-database'
import { N8nLaunchJournal } from './n8n-launch-journal'

const payload = z
  .object({
    workflowRunId: z.string().min(1),
    intentId: z.string().min(1),
    createdAt: z.string().min(1),
    triggerRequestedAt: z.string().optional()
  })
  .strict()
const initial = { workflowRunId: 'run', intentId: 'intent', createdAt: '2026-10-07T00:00:00Z' }
const cleanup: (() => void)[] = []
afterEach(() =>
  cleanup
    .splice(0)
    .toReversed()
    .forEach((close) => close())
)

describe('one n8n launch journal with caller-scoped records', () => {
  it('bounds cold verification while skipping only current proven terminal executions', () => {
    const db = openCollaborationDatabase(':memory:')
    cleanup.push(() => db.close())
    const schema = payload.extend({
      executionId: z.string(),
      terminalExecution: z.object({ id: z.string(), status: z.string() }).optional()
    })
    const journal = new N8nLaunchJournal(db, 'workflow', schema.parse)
    for (const workflowRunId of ['pending', 'done', 'retried']) {
      journal.update(workflowRunId, () => ({
        ...initial,
        workflowRunId,
        intentId: `intent-${workflowRunId}`,
        triggerRequestedAt: initial.createdAt,
        executionId: workflowRunId,
        ...(workflowRunId === 'pending'
          ? {}
          : {
              terminalExecution: {
                id: workflowRunId === 'done' ? 'done' : 'older-execution',
                status: 'success'
              }
            })
      }))
    }
    expect(
      journal
        .listForRecovery(10)
        .map((entry) => entry.workflowRunId)
        .sort()
    ).toEqual(['pending', 'retried'])
    expect(journal.listForRecovery(1)).toHaveLength(1)
    expect(() => journal.listForRecovery(-1)).toThrow()
  })
  it('keeps caller identities separate and exposes only review rows to historical readers', () => {
    const db = openCollaborationDatabase(':memory:')
    cleanup.push(() => db.close())
    const review = new N8nLaunchJournal(db, 'review', (value) => payload.parse(value))
    const workflow = new N8nLaunchJournal(db, 'workflow', (value) => payload.parse(value))
    review.update(initial.workflowRunId, () => initial)
    workflow.update(initial.workflowRunId, () => ({
      ...initial,
      triggerRequestedAt: 'workflow-trigger'
    }))
    expect(review.get('run')).toEqual(initial)
    expect(workflow.get('run')?.triggerRequestedAt).toBe('workflow-trigger')
    expect(review.list()).toEqual([initial])
    expect(workflow.list()).toHaveLength(1)
    const legacyRows = db.prepare('SELECT launch_json FROM n8n_review_launches').all()
    expect(legacyRows).toEqual([{ launch_json: JSON.stringify(initial) }])
    expect(() => db.prepare('DELETE FROM n8n_review_launches').run()).toThrow()
  })

  it('does not reserve two runs for the same caller intent', () => {
    const db = openCollaborationDatabase(':memory:')
    cleanup.push(() => db.close())
    const journal = new N8nLaunchJournal(db, 'workflow', (value) => payload.parse(value))
    journal.update('run', () => initial)
    expect(() => journal.update('other', () => ({ ...initial, workflowRunId: 'other' }))).toThrow()
    expect(journal.get('run')).toEqual(initial)
    expect(journal.get('other')).toBeNull()
  })

  it('rolls back invalid mutations and refuses changing the journal key', () => {
    const db = openCollaborationDatabase(':memory:')
    cleanup.push(() => db.close())
    const journal = new N8nLaunchJournal(db, 'workflow', (value) => payload.parse(value))
    journal.update('run', () => initial)
    expect(() => journal.update('run', () => ({ ...initial, workflowRunId: 'other' }))).toThrow(
      'n8n_launch_journal_identity_changed'
    )
    expect(() => journal.update('run', () => ({ ...initial, intentId: 'other' }))).toThrow(
      'n8n_launch_journal_identity_changed'
    )
    expect(() => journal.update('run', () => ({ ...initial, createdAt: 'other' }))).toThrow(
      'n8n_launch_journal_identity_changed'
    )
    expect(() => journal.update('run', () => ({ ...initial, intentId: '' }))).toThrow()
    expect(journal.get('run')).toEqual(initial)
    journal.update('run', (previous) => ({
      ...payload.parse(previous),
      triggerRequestedAt: 'time'
    }))
    expect(journal.get('run')?.triggerRequestedAt).toBe('time')
  })

  it('retains trigger facts across reopening without triggering execution', () => {
    const directory = mkdtempSync(join(tmpdir(), 'n8n-launch-journal-'))
    cleanup.push(() => rmSync(directory, { recursive: true, force: true }))
    const path = join(directory, 'kernel.sqlite')
    const first = openCollaborationDatabase(path)
    const expected = { ...initial, triggerRequestedAt: 'time' }
    new N8nLaunchJournal(first, 'workflow', (value) => payload.parse(value)).update(
      'run',
      () => expected
    )
    first.close()
    const reopened = openCollaborationDatabase(path)
    cleanup.push(() => reopened.close())
    expect(
      new N8nLaunchJournal(reopened, 'workflow', (value) => payload.parse(value)).get('run')
    ).toEqual(expected)
  })

  it('migrates exact v15 review bytes and keeps the old name as a read-only view', () => {
    const directory = mkdtempSync(join(tmpdir(), 'n8n-launch-v15-'))
    cleanup.push(() => rmSync(directory, { recursive: true, force: true }))
    const path = join(directory, 'kernel.sqlite')
    const old = new Database(path)
    old.exec(`CREATE TABLE n8n_review_launches (
      workflow_run_id TEXT PRIMARY KEY, intent_id TEXT NOT NULL UNIQUE,
      launch_json TEXT NOT NULL, created_at TEXT NOT NULL
    ); PRAGMA user_version = 15;`)
    const original = JSON.stringify(initial, null, 2)
    old
      .prepare('INSERT INTO n8n_review_launches VALUES (?, ?, ?, ?)')
      .run('run', 'intent', original, initial.createdAt)
    old.close()
    const migrated = openCollaborationDatabase(path)
    cleanup.push(() => migrated.close())
    expect(migrated.pragma('user_version', { simple: true })).toBe(19)
    expect(migrated.prepare('SELECT launch_json FROM n8n_review_launches').get()).toEqual({
      launch_json: original
    })
    expect(
      migrated.prepare("SELECT type FROM sqlite_master WHERE name = 'n8n_review_launches'").get()
    ).toEqual({ type: 'view' })
    expect(
      new N8nLaunchJournal(migrated, 'review', (value) => payload.parse(value)).get('run')
    ).toEqual(initial)
    expect(
      new N8nLaunchJournal(migrated, 'workflow', (value) => payload.parse(value)).get('run')
    ).toBeNull()
  })
})
