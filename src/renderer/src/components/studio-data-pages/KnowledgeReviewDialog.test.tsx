import { StrictMode } from 'react'
// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { KnowledgeReviewDialog } from './KnowledgeReviewDialog'
import { knowledgeRowFixture, knowledgeDetailFixture } from './knowledge-source.fixtures'
vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
afterEach(cleanup)
const row = knowledgeRowFixture()
const props = {
  entry: row,
  review: true,
  connected: true,
  busy: false,
  onClose: vi.fn(),
  onSubmit: vi.fn()
}
it('loads once by ID and displays only canonical authoritative fields, then preserves the original while editing', async () => {
  const load = vi.fn(async () => knowledgeDetailFixture())
  const submit = vi.fn()
  render(
    <KnowledgeReviewDialog
      {...props}
      entry={{ ...row, title: 'Old row title', scope: 'old-scope', body: 'Old row body' }}
      loadDetail={load}
      onSubmit={submit}
    />
  )
  await screen.findByRole('heading', { name: 'Canonical title' })
  expect(screen.queryByText('Old row title')).toBeNull()
  expect(screen.queryByText('old-scope')).toBeNull()
  expect(screen.queryByText('Old row body')).toBeNull()
  expect(load).toHaveBeenCalledExactlyOnceWith(row.id)
  expect(screen.getByText('a'.repeat(64))).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Rewrite before approval' }))
  const draft = screen.getByRole('textbox')
  fireEvent.change(draft, { target: { value: '' } })
  fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
  expect(submit).toHaveBeenCalledWith(
    expect.objectContaining({
      title: 'Canonical title',
      body: 'Original body',
      scope: 'project',
      source_revision: 'a'.repeat(64),
      source_metadata: row.source_metadata
    }),
    'active',
    ''
  )
  expect(load).toHaveBeenCalledTimes(1)
})
it('shows read-only failure without an optional loader and never falls back to row body', async () => {
  render(<KnowledgeReviewDialog {...props} />)
  await screen.findByRole('alert')
  expect(screen.queryByText('Original body')).toBeNull()
  for (const name of ['Approve', 'Retire', 'Rewrite before approval']) {
    expect(screen.getByRole('button', { name }).hasAttribute('disabled')).toBe(true)
  }
})
it('ignores a late reply after changing IDs and after closing', async () => {
  let resolveFirst: ((reply: unknown) => void) | undefined
  const load = vi.fn((id: string) =>
    id === row.id
      ? new Promise<unknown>((resolve) => {
          resolveFirst = resolve
        })
      : Promise.resolve(knowledgeDetailFixture('candidate', 'b'.repeat(64), 'k-fedcba9876543210'))
  )
  const { rerender } = render(<KnowledgeReviewDialog {...props} loadDetail={load} />)
  expect(screen.getByRole('button', { name: 'Approve' }).hasAttribute('disabled')).toBe(true)
  rerender(
    <KnowledgeReviewDialog
      {...props}
      entry={{ ...row, id: 'k-fedcba9876543210' }}
      loadDetail={load}
    />
  )
  await screen.findByText('b'.repeat(64))
  await act(async () => {
    resolveFirst?.(knowledgeDetailFixture())
  })
  expect(screen.queryByText('a'.repeat(64))).toBeNull()
  rerender(<KnowledgeReviewDialog {...props} entry={null} loadDetail={load} />)
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})
it('rejects an invalid detail rather than offering decisions', async () => {
  render(
    <KnowledgeReviewDialog
      {...props}
      loadDetail={async () => knowledgeDetailFixture('candidate', 'bad-sha')}
    />
  )
  await screen.findByRole('alert')
  expect(screen.getByRole('button', { name: 'Approve' }).hasAttribute('disabled')).toBe(true)
  expect(screen.getByRole('button', { name: 'Retire' }).hasAttribute('disabled')).toBe(true)
})
it('keeps stale active reasons unusable while allowing retirement of the displayed original', async () => {
  const submit = vi.fn()
  render(
    <KnowledgeReviewDialog
      {...props}
      entry={{ ...row, status: 'active', review_reasons: ['expired'] }}
      loadDetail={async () => knowledgeDetailFixture('active', 'b'.repeat(64))}
      onSubmit={submit}
    />
  )
  await screen.findByText(
    'Original changed since this list loaded; refresh the review list before approving.'
  )
  expect(screen.getByRole('button', { name: 'Approve' }).hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Retire' }))
  expect(submit).toHaveBeenCalledWith(
    expect.objectContaining({
      source_revision: 'b'.repeat(64),
      status: 'active',
      body: 'Original body'
    }),
    'retired'
  )
})
it('reloads only on explicit action and clears the draft and pending decision', async () => {
  const load = vi
    .fn()
    .mockResolvedValueOnce(knowledgeDetailFixture())
    .mockResolvedValueOnce(knowledgeDetailFixture('candidate', 'b'.repeat(64)))
  render(<KnowledgeReviewDialog {...props} loadDetail={load} />)
  await screen.findByText('a'.repeat(64))
  fireEvent.click(screen.getByRole('button', { name: 'Rewrite before approval' }))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Discarded draft' } })
  fireEvent.click(screen.getByRole('button', { name: 'Reload original' }))
  await screen.findByText('b'.repeat(64))
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(screen.queryByText('Discarded draft')).toBeNull()
  expect(load).toHaveBeenCalledTimes(2)
})

it.each(['expired', 'negative_feedback', 'use_unconfirmed'] as const)(
  'allows a same-version active review with %s',
  async (reason) => {
    render(
      <KnowledgeReviewDialog
        {...props}
        entry={{ ...row, status: 'active', review_reasons: [reason] }}
        loadDetail={async () => knowledgeDetailFixture('active')}
      />
    )
    await screen.findByText('Original body')
    expect(screen.getByRole('button', { name: 'Approve' }).hasAttribute('disabled')).toBe(false)
  }
)
it('loads once under StrictMode and ignores a response after closing', async () => {
  let finish: ((reply: unknown) => void) | undefined
  const load = vi.fn(
    () =>
      new Promise<unknown>((resolve) => {
        finish = resolve
      })
  )
  const { rerender } = render(
    <StrictMode>
      <KnowledgeReviewDialog {...props} loadDetail={load} />
    </StrictMode>
  )
  await waitFor(() => expect(load).toHaveBeenCalledTimes(1))
  rerender(
    <StrictMode>
      <KnowledgeReviewDialog {...props} entry={null} loadDetail={load} />
    </StrictMode>
  )
  await act(async () => {
    finish?.(knowledgeDetailFixture())
  })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.queryByText('Original body')).toBeNull()
})
it('keeps a retired source read-only', async () => {
  render(
    <KnowledgeReviewDialog {...props} loadDetail={async () => knowledgeDetailFixture('retired')} />
  )
  await screen.findByText('Original body')
  expect(screen.getByRole('button', { name: 'Approve' }).hasAttribute('disabled')).toBe(true)
  expect(screen.getByRole('button', { name: 'Retire' }).hasAttribute('disabled')).toBe(true)
})

it('shows the differing-version banner but permits approval of the displayed candidate', async () => {
  const submit = vi.fn()
  render(
    <KnowledgeReviewDialog
      {...props}
      loadDetail={async () => knowledgeDetailFixture('candidate', 'b'.repeat(64))}
      onSubmit={submit}
    />
  )
  await screen.findByText(
    'This original differs from the list. Any decision applies to the version displayed here.'
  )
  fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
  expect(submit).toHaveBeenCalledWith(
    expect.objectContaining({ source_revision: 'b'.repeat(64) }),
    'active',
    undefined
  )
})
