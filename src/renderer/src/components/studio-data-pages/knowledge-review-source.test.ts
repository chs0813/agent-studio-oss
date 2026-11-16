import { expect, it } from 'vitest'
import {
  canonicalKnowledgeSource,
  reviewDecision,
  reviewListSource
} from './knowledge-review-source'
import {
  originalKnowledgeMetadata as metadata,
  knowledgeDetailFixture as detailFixture
} from './knowledge-source.fixtures'
it('builds authoritative entry from the validated detail only', () => {
  const source = canonicalKnowledgeSource(metadata.id, detailFixture())
  expect(source.title).toBe(metadata.title)
  expect(source.body).toBe('Original body')
  expect(source.source_metadata).toEqual(metadata)
  expect(source.source_revision).toBe('a'.repeat(64))
})
it.each(['expired', 'negative_feedback', 'use_unconfirmed'] as const)(
  'permits active re-review with genuine %s reasons at the same revision',
  (reason) => {
    const source = canonicalKnowledgeSource(metadata.id, detailFixture('active'))
    expect(reviewDecision(source, { ...source, review_reasons: [reason] }, true).approve).toBe(true)
    expect(reviewDecision(source, { ...source, review_reasons: [reason] }, false).approve).toBe(
      false
    )
  }
)
it('invalidates stale active reasons but allows an explicitly displayed newer candidate', () => {
  const active = canonicalKnowledgeSource(metadata.id, detailFixture('active', 'b'.repeat(64)))
  const row = { ...active, source_revision: 'a'.repeat(64), review_reasons: ['expired'] as const }
  expect(
    reviewDecision(active, { ...row, review_reasons: [...row.review_reasons] }, true)
  ).toMatchObject({ approve: false, retire: true, changed: true })
  const candidate = canonicalKnowledgeSource(
    metadata.id,
    detailFixture('candidate', 'b'.repeat(64))
  )
  expect(
    reviewDecision(candidate, { ...row, review_reasons: [...row.review_reasons] }, true).approve
  ).toBe(true)
  expect(reviewDecision(active, { ...active, review_reasons: [] }, true).approve).toBe(false)
})
it('rejects mismatched identity, SHA, absent metadata and empty original', () => {
  for (const invalid of [
    { ...detailFixture(), detail: { ...detailFixture().detail, knowledgeId: 'other' } },
    detailFixture('candidate', 'not-a-sha'),
    {
      ...detailFixture(),
      detail: {
        ...detailFixture().detail,
        snapshot: { metadata: { ...metadata, id: 'k-fedcba9876543210' }, body: 'text' }
      }
    },
    {
      ok: true,
      detail: {
        knowledgeId: metadata.id,
        sourceRevision: 'a'.repeat(64),
        snapshot: { body: 'text' }
      }
    },
    { ...detailFixture(), detail: { ...detailFixture().detail, snapshot: { metadata, body: '' } } }
  ]) {
    expect(() => canonicalKnowledgeSource(metadata.id, invalid)).toThrow()
  }
})
it('only accepts complete, consistent review-list snapshots for direct actions', () => {
  const source = canonicalKnowledgeSource(metadata.id, detailFixture())
  expect(reviewListSource(source)?.source_metadata).toEqual(metadata)
  expect(reviewListSource({ ...source, body: undefined })).toBeNull()
  expect(reviewListSource({ ...source, title: 'Stale row title' })).toBeNull()
})
