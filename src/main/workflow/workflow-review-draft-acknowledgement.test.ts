import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { workflowReviewDraftAcknowledged } from './workflow-review-draft-acknowledgement'
import { nativeFixture } from './workflow-review-intent-native.fixture'

function report(body = 'Long report with Unicode （） and {{literal}}') {
  const payload = { title: 'Report', body, artifactPath: 'review-draft.json' }
  const draftSha256 = `sha256:${createHash('sha256').update(JSON.stringify(payload), 'utf8').digest('hex')}`
  return { ...payload, draftSha256 }
}

function reference(draft = report()) {
  return { kind: 'workflow_report_sha256', sha256: draft.draftSha256 }
}

describe('bound report digest acknowledgement', () => {
  it('supports unchanged legacy values without requiring an opt-in report', () => {
    for (const draft of ['legacy', { requirement: 'isolation' }, null, [1, 2]]) {
      expect(workflowReviewDraftAcknowledged(draft, draft)).toBe(true)
    }
    expect(workflowReviewDraftAcknowledged(JSON.stringify(report()), report())).toBe(false)
  })

  it('recomputes the producer digest using a fixed field order', () => {
    const draft = report()
    const reordered = {
      artifactPath: draft.artifactPath,
      draftSha256: draft.draftSha256,
      body: draft.body,
      title: draft.title
    }
    expect(workflowReviewDraftAcknowledged(reference(draft), reordered)).toBe(true)
    expect(workflowReviewDraftAcknowledged(reference(draft), { ...draft, extra: true })).toBe(false)
  })

  it.each([undefined, 2])(
    'rejects the full report file digest with JSON indentation %s',
    (indent) => {
      const draft = report()
      const fileDigest = `sha256:${createHash('sha256')
        .update(JSON.stringify(draft, null, indent), 'utf8')
        .digest('hex')}`
      expect(fileDigest).not.toBe(draft.draftSha256)
      expect(
        workflowReviewDraftAcknowledged(
          { kind: 'workflow_report_sha256', sha256: fileDigest },
          draft
        )
      ).toBe(false)
      expect(workflowReviewDraftAcknowledged(reference(draft), draft)).toBe(true)
    }
  )

  it.each(['title', 'body', 'artifactPath'] as const)(
    'rejects a changed %s with the old digest',
    (field) => {
      const draft = report()
      expect(
        workflowReviewDraftAcknowledged(reference(draft), { ...draft, [field]: 'changed' })
      ).toBe(false)
    }
  )

  it('rejects fabricated, stale, malformed and escaped acknowledgements', () => {
    const draft = report()
    const forged = `sha256:${'a'.repeat(64)}`
    for (const received of [
      { ...reference(draft), sha256: forged },
      reference(report('previous round')),
      { ...reference(draft), extra: true },
      { ...reference(draft), kind: 'unknown' },
      JSON.stringify(reference(draft)),
      null
    ]) {
      expect(workflowReviewDraftAcknowledged(received, draft)).toBe(false)
    }
    // Matching producer/reviewer claims are insufficient: main hashes the actual payload.
    expect(
      workflowReviewDraftAcknowledged(
        { ...reference(draft), sha256: forged },
        { ...draft, draftSha256: forged }
      )
    ).toBe(false)
  })

  it.each(['accept', 'rework'] as const)(
    'promotes a real bound native %s without echoing the report',
    async (decision) => {
      const f = nativeFixture()
      const draft = report()
      Reflect.deleteProperty(f.provider.draft, 'requirement')
      Object.assign(f.provider.draft, draft)
      f.provider.review.receivedDraft = reference(draft)
      f.provider.review.decision = decision
      try {
        f.dispatcher.prepare(f.f.intent)
        const { workflowRunId } = await f.dispatcher.dispatch(f.f.call)
        await vi.waitFor(() => expect(f.authority.get(workflowRunId)?.status).toBe('completed'))
        const evidence = f.dispatcher.readVerdictEvidence('intent')
        expect(evidence.draftValue).toEqual(draft)
        expect(evidence.verdict.receivedDraft).toEqual(reference(draft))
        expect(f.provider.sends[1]!.prompt).toContain(draft.body)
        expect(f.dispatcher.promote('intent').contract.status).toBe(
          decision === 'accept' ? 'accepted' : 'rework_requested'
        )
        expect(f.provider.sends).toHaveLength(2)
      } finally {
        f.db.close()
      }
    }
  )

  it.each(['forged-producer', 'stale-round', 'missing-receipt', 'object-reasons'] as const)(
    'refuses native promotion with %s evidence',
    async (kind) => {
      const f = nativeFixture()
      const draft = report()
      Reflect.deleteProperty(f.provider.draft, 'requirement')
      Object.assign(f.provider.draft, draft)
      f.provider.review.receivedDraft = reference(draft)
      if (kind === 'forged-producer') {
        const forged = `sha256:${'a'.repeat(64)}`
        Object.assign(f.provider.draft, { draftSha256: forged })
        f.provider.review.receivedDraft = { ...reference(draft), sha256: forged }
      }
      if (kind === 'stale-round') {
        f.provider.review.receivedDraft = reference(report('old round'))
      }
      if (kind === 'object-reasons') {
        f.provider.review.decision = 'rework'
        // Reproduce the malformed live provider output without weakening the typed fixture.
        Reflect.set(f.provider.review, 'reasons', [
          { requirement: 'Isolation', defect: 'Missing boundary', revision: 'Explain it' }
        ])
      }
      try {
        f.dispatcher.prepare(f.f.intent)
        const { workflowRunId } = await f.dispatcher.dispatch(f.f.call)
        await vi.waitFor(() => expect(f.authority.get(workflowRunId)?.status).toBe('completed'))
        if (kind === 'missing-receipt') {
          const taskId = f.authority.getNodeExecutionIdentity(workflowRunId, 'reviewer')!.taskId
          f.db.db
            .prepare("UPDATE tasks SET result = json_remove(result, '$.inputReceipt') WHERE id = ?")
            .run(taskId)
        }
        expect(() => f.dispatcher.promote('intent')).toThrow(
          kind === 'missing-receipt'
            ? 'workflow_review_input_receipt_missing'
            : 'workflow_review_verdict_mismatch'
        )
        expect(f.f.kernel.getWorkflowReviewContract('contract')).toBeNull()
        expect(f.provider.sends).toHaveLength(2)
      } finally {
        f.db.close()
      }
    }
  )
})
