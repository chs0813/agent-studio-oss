import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { CollaborationKernelRepository } from './collaboration-kernel-repository'
import { reviewWorkflowOptions } from '../workflow-n8n/n8n-review-workflow.fixture'

const cleanups: (() => void)[] = []
afterEach(() => {
  while (cleanups.length) {
    cleanups.pop()?.()
  }
})

describe('n8n review admission on the existing kernel database', () => {
  it('upgrades schema 13 without rewriting prior review round input or adding a second database', () => {
    const directory = mkdtempSync(join(tmpdir(), 'studio-review-schema-'))
    cleanups.push(() => rmSync(directory, { recursive: true, force: true }))
    const path = join(directory, 'kernel.db')
    let repository = new CollaborationKernelRepository(path)
    cleanups.push(() => repository.close())
    const written = repository.putWorkflowReviewRoundInput({
      workflowRunId: 'legacy-review',
      roundInput: reviewWorkflowOptions.roundInput,
      createdAt: '2026-10-06T00:00:00Z'
    }).roundInput
    repository.close()
    // This owned fixture reconstructs the pre-admission schema, keeping its existing rows.
    const old = new Database(path)
    old.exec('DROP TABLE n8n_review_native_admissions')
    old.pragma('user_version = 13')
    old.close()
    repository = new CollaborationKernelRepository(path)
    expect(repository.getWorkflowReviewRoundInput('legacy-review')).toEqual(written)
    expect(repository.getN8nReviewNativeAdmission('missing')).toBeNull()
    const upgraded = new Database(path)
    expect(upgraded.pragma('user_version', { simple: true })).toBe(19)
    upgraded.close()
  })
})
