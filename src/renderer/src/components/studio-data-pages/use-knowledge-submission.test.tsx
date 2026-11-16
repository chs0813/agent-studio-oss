import type { StudioKnowledgeApprovalRequest } from '../../../../shared/studio-knowledge'
// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useKnowledgeSubmission } from './use-knowledge-submission'
import { knowledgeRowFixture } from './knowledge-source.fixtures'
vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
const approvalRef = 'studio://approval/original/attention'
afterEach(cleanup)
it('shows a controlled refusal and the original approval reference without losing its cause', async () => {
  const cause = { ok: true, status: 'declined', applied: false, approvalRef, result: null }
  const failure = new Error(`The review was declined. ${approvalRef}`, { cause })
  const { result } = renderHook(() =>
    useKnowledgeSubmission(async () => {
      throw failure
    }, vi.fn())
  )
  await act(async () => {
    await result.current.submit([knowledgeRowFixture()], 'active')
  })
  expect(result.current.notice).toContain('The review was declined.')
  expect(result.current.notice).toContain(approvalRef)
  expect(result.current.failure).toBe(failure)
  if (!(result.current.failure instanceof Error)) {
    throw new Error('original error missing')
  }
  expect(result.current.failure.cause).toBe(cause)
})
it('keeps only the applied prefix on partial failure and does not call the full-success action', async () => {
  const first = knowledgeRowFixture()
  const failed = { ...first, id: 'k-fedcba9876543210' }
  const skipped = { ...first, id: 'k-1234567890abcdef' }
  const cause = {
    ok: true,
    status: 'approved',
    applied: false,
    approvalRef,
    result: { ok: false, error: { code: 'invalid' } }
  }
  const failure = new Error(
    `The reviewed source has changed. Refresh and review it again. ${approvalRef}`,
    { cause }
  )
  const callback = vi.fn(async (request: StudioKnowledgeApprovalRequest) => {
    if (request.knowledgeId === failed.id) {
      throw failure
    }
  })
  const fullSuccess = vi.fn()
  const partial = vi.fn()
  const { result } = renderHook(() => useKnowledgeSubmission(callback, fullSuccess, partial))
  await act(async () => {
    await result.current.submit([first, failed, skipped], 'active')
  })
  expect(callback.mock.calls.map(([request]) => request.knowledgeId)).toEqual([first.id, failed.id])
  expect(partial).toHaveBeenCalledExactlyOnceWith([first.id])
  expect(fullSuccess).not.toHaveBeenCalled()
  expect(result.current.notice).toContain('The reviewed source has changed.')
  expect(result.current.notice).toContain(approvalRef)
  expect(result.current.failure).toBe(failure)
})
it('does not echo arbitrary errors, causes or a malformed reference', async () => {
  const failure = new Error('private-token-value', {
    cause: {
      ok: true,
      status: 'declined',
      applied: false,
      approvalRef: 'https://example.test/?token=private-token-value',
      result: 'private-token-value'
    }
  })
  const { result } = renderHook(() =>
    useKnowledgeSubmission(async () => {
      throw failure
    }, vi.fn())
  )
  await act(async () => {
    await result.current.submit([knowledgeRowFixture()], 'active')
  })
  expect(result.current.notice).toBe('Could not submit approval. Retry from the original record.')
  expect(result.current.notice).not.toContain('private-token-value')
  expect(result.current.failure).toBe(failure)
})
it.each([
  'The reviewed source has changed. Refresh and review it again.',
  'Enter a non-empty revised body.',
  'The knowledge approval service is not ready.'
])(
  'preserves the controlled mapper message %s without rendering arbitrary text',
  async (message) => {
    const failure = new Error(message)
    const { result } = renderHook(() =>
      useKnowledgeSubmission(async () => {
        throw failure
      }, vi.fn())
    )
    await act(async () => {
      await result.current.submit([knowledgeRowFixture()], 'active')
    })
    expect(result.current.notice).toBe(message)
    expect(result.current.failure).toBe(failure)
  }
)

it('renders only the controlled result even when a native cause contains private details', async () => {
  const cause = {
    ok: true,
    status: 'declined',
    applied: false,
    approvalRef,
    result: { privateDetail: 'private-token-value' }
  }
  const failure = new Error('private-token-value', { cause })
  const { result } = renderHook(() =>
    useKnowledgeSubmission(async () => {
      throw failure
    }, vi.fn())
  )
  await act(async () => {
    await result.current.submit([knowledgeRowFixture()], 'active')
  })
  expect(result.current.notice).toBe(`The review was declined. ${approvalRef}`)
  expect(result.current.notice).not.toContain('private-token-value')
  expect(result.current.failure).toBe(failure)
})
