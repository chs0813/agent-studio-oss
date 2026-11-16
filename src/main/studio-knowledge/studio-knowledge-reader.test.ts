import { expect, it, vi } from 'vitest'
import { readStudioKnowledge } from './studio-knowledge-reader'
import { sourceEntry, sourceMetadata } from './studio-knowledge-read.fixture'

function client() {
  return { reviewList: vi.fn(), knowledgeList: vi.fn(), stats: vi.fn() }
}
it('maps Q1 reviews to the original public verb and preserves the complete canonical snapshot', async () => {
  const evolve = client()
  evolve.reviewList.mockResolvedValue({
    ok: true,
    result: { items: [{ ...sourceEntry, review_reasons: ['candidate'] }], stale_ids: [] }
  })
  const response = await readStudioKnowledge(evolve, { kind: 'reviews' })
  expect(evolve.reviewList).toHaveBeenCalledWith({ limit: 40 })
  expect(response).toMatchObject({
    ok: true,
    kind: 'reviews',
    value: {
      cursor: null,
      items: [
        {
          source_metadata: sourceMetadata,
          source_revision: sourceEntry.source_revision,
          body: sourceEntry.body,
          review_reasons: ['candidate']
        }
      ]
    }
  })
  expect(evolve.knowledgeList).not.toHaveBeenCalled()
})
it('rejects incomplete or mismatched review sources instead of approving summaries or index rows', async () => {
  const evolve = client()
  for (const item of [
    { ...sourceEntry, source_metadata: undefined },
    { ...sourceEntry, body: undefined },
    { ...sourceEntry, source_revision: 'not-a-file-hash' },
    { ...sourceEntry, source_metadata: { ...sourceMetadata, id: 'k-1111111111111111' } },
    {
      ...sourceEntry,
      status: 'active',
      source_metadata: { ...sourceMetadata, status: 'active' },
      review_reasons: ['candidate']
    },
    { ...sourceEntry, review_reasons: ['unknown'] }
  ]) {
    evolve.reviewList.mockResolvedValueOnce({ ok: true, result: { items: [item] } })
    expect(await readStudioKnowledge(evolve, { kind: 'reviews' })).toEqual({
      ok: false,
      error: 'invalid'
    })
  }
})
it('keeps real knowledge cursor pagination and rejects unsupported review cursors before invoking Evolve', async () => {
  const evolve = client()
  expect(await readStudioKnowledge(evolve, { kind: 'reviews', cursor: 'old' })).toEqual({
    ok: false,
    error: 'invalid'
  })
  expect(evolve.reviewList).not.toHaveBeenCalled()
  evolve.knowledgeList.mockResolvedValue({ ok: true, result: { items: [], cursor: 'next' } })
  expect(
    await readStudioKnowledge(evolve, {
      kind: 'knowledge',
      filters: { status: 'active' },
      cursor: 'previous'
    })
  ).toEqual({ ok: true, kind: 'knowledge', value: { items: [], cursor: 'next' } })
  expect(evolve.knowledgeList).toHaveBeenCalledWith({
    filters: { status: 'active' },
    cursor: 'previous',
    limit: 40
  })
})
it('preserves unavailable and invalid states and validates inputs before any owner call', async () => {
  const evolve = client()
  evolve.stats.mockResolvedValueOnce({ ok: false, error: { code: 'unavailable' } })
  expect(await readStudioKnowledge(evolve, { kind: 'stats' })).toEqual({
    ok: false,
    error: 'unavailable'
  })
  expect(evolve.stats).toHaveBeenCalledWith({ window: '7d' })
  await expect(readStudioKnowledge(evolve, { kind: 'reviews', shell: 'extra' })).rejects.toThrow()
  expect(evolve.reviewList).not.toHaveBeenCalled()
})

it('preserves unknown candidate creation counts from the original stats owner', async () => {
  const evolve = client()
  evolve.stats.mockResolvedValue({
    ok: true,
    result: {
      as_of: '2026-11-01T00:00:00Z',
      window: '7d',
      health: {
        daily: { status: 'normal' },
        distill: { status: 'unknown' },
        index: { status: 'normal' },
        database_bytes: 0
      },
      knowledge: {
        pending: 0,
        oldest_pending_days: null,
        new_candidates_this_week: null,
        approved_this_week: 0,
        retired_this_week: 0
      },
      usage: { delivered: 0, used: 0, reference_rate: null, status: 'unknown' },
      systems: []
    }
  })
  expect(await readStudioKnowledge(evolve, { kind: 'stats' })).toMatchObject({
    ok: true,
    kind: 'stats',
    value: { knowledge: { new_candidates_this_week: null } }
  })
})
