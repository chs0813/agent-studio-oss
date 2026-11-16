// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n/i18n'
import type {
  StudioKnowledgeApprovalRequest,
  StudioKnowledgeEntry
} from '../../../../shared/studio-knowledge'
import {
  StudioKnowledgeMetadataSchema,
  type StudioKnowledgeReviewRequest
} from '../../../../shared/studio-knowledge-approval'
import type { StudioKnowledgeReviewResponse } from '../../../../shared/studio-knowledge-api'
import {
  knowledgeApprovalRequest,
  requestStudioKnowledgeApproval,
  studioKnowledgeProvider
} from './studio-knowledge-approval-callback'

const metadata = StudioKnowledgeMetadataSchema.parse({
  id: 'k-0123456789abcdef',
  type: 'method',
  status: 'candidate',
  title: 'Original',
  scope: 'project',
  systems: ['codex'],
  signature: 'original-signature',
  evidence: ['original-evidence'],
  updated: '2026-11-01',
  approved_by: null,
  supersedes: null,
  topics: [],
  review_after: '2026-12-01'
})
const entry: StudioKnowledgeEntry = {
  ...metadata,
  summary: 'Summary is not the original',
  body: 'Original body',
  source_revision: 'a'.repeat(64),
  source_metadata: metadata
}
const proposal: StudioKnowledgeApprovalRequest = {
  knowledgeId: entry.id,
  status: 'active',
  sourceSnapshot: entry,
  sourceRevision: entry.source_revision
}
const review = vi.fn(
  async (_input: StudioKnowledgeReviewRequest): Promise<StudioKnowledgeReviewResponse> => ({
    ok: true,
    approvalRef: 'studio://approval/room/attention',
    status: 'approved',
    applied: true,
    result: {
      schema_version: 'evolve-api.v1',
      ok: true,
      result: { id: entry.id, status: 'active' }
    }
  })
)
const detail = vi.fn()
beforeEach(async () => {
  vi.clearAllMocks()
  await i18n.changeLanguage('en')
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { studioKnowledge: { review, detail } }
  })
})

describe('canonical Q1 approval callback', () => {
  it('explains that a revised body must not be empty before requesting approval', async () => {
    await expect(requestStudioKnowledgeApproval({ ...proposal, body: ' \n ' })).rejects.toThrow(
      'Enter a non-empty revised body.'
    )
    expect(review).not.toHaveBeenCalled()
    expect(detail).not.toHaveBeenCalled()
  })

  it('loads the canonical original by ID through the native provider without approving', async () => {
    const response = {
      ok: true,
      detail: {
        knowledgeId: entry.id,
        sourceRevision: entry.source_revision,
        snapshot: { metadata, body: entry.body }
      }
    }
    detail.mockResolvedValueOnce(response)
    const load = studioKnowledgeProvider.loadDetail
    if (!load) {
      throw new Error('native detail loader missing')
    }
    expect(await load(entry.id)).toBe(response)
    expect(detail).toHaveBeenCalledExactlyOnceWith({ knowledgeId: entry.id })
    expect(review).not.toHaveBeenCalled()
  })
  it('maps the official sourceSnapshot and rewrite into the original strict operator request', async () => {
    await requestStudioKnowledgeApproval({ ...proposal, body: 'Reviewed rewrite' })
    expect(review).toHaveBeenCalledExactlyOnceWith({
      knowledge: {
        knowledgeId: entry.id,
        sourceRevision: entry.source_revision,
        action: 'active',
        snapshot: { metadata, body: 'Original body' },
        proposedBody: 'Reviewed rewrite'
      },
      decision: 'approve'
    })
    expect(detail).not.toHaveBeenCalled()
  })

  it('never replaces a missing or mismatched reviewed original with a newer detail read', async () => {
    await expect(
      requestStudioKnowledgeApproval({ knowledgeId: entry.id, status: 'active' })
    ).rejects.toThrow(/original source/)
    await expect(
      requestStudioKnowledgeApproval({ ...proposal, sourceRevision: 'b'.repeat(64) })
    ).rejects.toThrow(/changed/)
    await expect(
      requestStudioKnowledgeApproval({ ...proposal, sourceSnapshot: { ...entry, body: undefined } })
    ).rejects.toThrow(/original source/)
    expect(detail).not.toHaveBeenCalled()
    expect(review).not.toHaveBeenCalled()
  })

  it('preserves the original reference and actual result when a prior active approval is superseded', async () => {
    const result: StudioKnowledgeReviewResponse = {
      ok: true,
      approvalRef: 'studio://approval/original/active',
      status: 'approved',
      applied: false,
      result: {
        schema_version: 'evolve-api.v1',
        ok: true,
        result: { id: entry.id, status: 'retired' }
      }
    }
    review.mockResolvedValueOnce(result)
    const error = await requestStudioKnowledgeApproval(proposal).catch((value) => value)
    expect(error).toBeInstanceOf(Error)
    if (!(error instanceof Error)) {
      throw new Error('expected the original approval error')
    }
    expect(error.message).toContain(result.approvalRef)
    expect(error.cause).toBe(result)
  })

  it.each(['pending', 'declined', 'expired'] as const)(
    'does not turn a %s review into a successful page action',
    async (status) => {
      review.mockResolvedValueOnce({
        ok: true,
        approvalRef: 'studio://approval/original/attention',
        status,
        applied: false,
        result: null
      })
      await expect(requestStudioKnowledgeApproval(proposal)).rejects.toThrow(
        'studio://approval/original/attention'
      )
    }
  )

  it('cannot rewrite a body as part of retiring a reviewed original', () => {
    expect(() =>
      knowledgeApprovalRequest({ ...proposal, status: 'retired', body: 'not a retirement' })
    ).toThrow()
  })
})
