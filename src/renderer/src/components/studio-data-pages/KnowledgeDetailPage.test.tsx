// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { StudioKnowledgePage } from './StudioKnowledgePage'
import { knowledgeRowFixture, knowledgeDetailFixture } from './knowledge-source.fixtures'
import { studioKnowledgeStatsSchema } from '../../../../shared/studio-knowledge'
vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
afterEach(cleanup)
const row = {
  ...knowledgeRowFixture(),
  body: undefined,
  source_metadata: undefined,
  title: 'Thin list title'
}
const read = async () => ({
  ok: true as const,
  kind: 'knowledge' as const,
  value: { items: [row], cursor: null }
})
it('routes a thin row Retire through the original dialog and submits only its displayed canonical snapshot', async () => {
  const load = vi.fn(async () => knowledgeDetailFixture())
  const callback = vi.fn(async () => undefined)
  render(<StudioKnowledgePage provider={{ read, loadDetail: load }} onRequestApproval={callback} />)
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Knowledge' }), { button: 0, ctrlKey: false })
  await screen.findByText(row.title)
  fireEvent.click(screen.getByRole('button', { name: 'Retire' }))
  const dialog = await screen.findByRole('dialog')
  await within(dialog).findByRole('heading', { name: 'Canonical title' })
  expect(callback).not.toHaveBeenCalled()
  expect(load).toHaveBeenCalledExactlyOnceWith(row.id)
  fireEvent.click(within(dialog).getByRole('button', { name: 'Retire' }))
  await waitFor(() => expect(callback).toHaveBeenCalledOnce())
  expect(callback).toHaveBeenCalledWith({
    knowledgeId: row.id,
    status: 'retired',
    sourceRevision: 'a'.repeat(64),
    sourceSnapshot: expect.objectContaining({
      title: 'Canonical title',
      source_revision: 'a'.repeat(64),
      source_metadata: knowledgeRowFixture().source_metadata,
      body: 'Original body'
    })
  })
})
it('keeps CAS rejection visible and does not fetch or replace the source at submit time', async () => {
  const load = vi.fn(async () => knowledgeDetailFixture())
  const callback = vi.fn(async () => {
    throw new Error('revision conflict')
  })
  render(<StudioKnowledgePage provider={{ read, loadDetail: load }} onRequestApproval={callback} />)
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Knowledge' }), { button: 0, ctrlKey: false })
  await screen.findByText(row.title)
  fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
  const dialog = await screen.findByRole('dialog')
  await within(dialog).findByText('Original body')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Rewrite before approval' }))
  fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Preserved draft' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Approve' }))
  await within(dialog).findByText('Could not submit approval. Retry from the original record.')
  expect(within(dialog).getByRole('textbox')).toHaveProperty('value', 'Preserved draft')
  expect(load).toHaveBeenCalledTimes(1)
  expect(within(dialog).getByText('a'.repeat(64))).toBeTruthy()
  expect(screen.queryByText('Submitted to knowledge promotion approval')).toBeNull()
})
it('keeps thin rows out of bulk selection and serializes a double-clicked confirmation', async () => {
  let complete: (() => void) | undefined
  const callback = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        complete = resolve
      })
  )
  render(
    <StudioKnowledgePage
      provider={{ read, loadDetail: async () => knowledgeDetailFixture() }}
      onRequestApproval={callback}
    />
  )
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Knowledge' }), { button: 0, ctrlKey: false })
  await screen.findByText(row.title)
  expect(screen.getByRole('checkbox').hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
  const dialog = await screen.findByRole('dialog')
  await within(dialog).findByText('Original body')
  const approve = within(dialog).getByRole('button', { name: 'Approve' })
  fireEvent.click(approve)
  fireEvent.click(approve)
  expect(callback).toHaveBeenCalledOnce()
  await act(async () => {
    complete?.()
  })
})
it('preserves genuinely unknown counts instead of coercing them to zero', () => {
  const stats = {
    as_of: 'now',
    window: '7d',
    health: {
      daily: { status: 'ok' },
      distill: { status: 'ok' },
      index: { status: 'ok' },
      database_bytes: 1
    },
    knowledge: {
      pending: 0,
      oldest_pending_days: null,
      new_candidates_this_week: null,
      approved_this_week: 0,
      retired_this_week: 0
    },
    usage: { delivered: 0, used: 0, reference_rate: null, status: 'ok' },
    systems: []
  }
  expect(studioKnowledgeStatsSchema.parse(stats).knowledge.new_candidates_this_week).toBeNull()
  expect(
    studioKnowledgeStatsSchema.parse({
      ...stats,
      knowledge: { ...stats.knowledge, new_candidates_this_week: 2 }
    }).knowledge.new_candidates_this_week
  ).toBe(2)
  expect(
    studioKnowledgeStatsSchema.safeParse({
      ...stats,
      knowledge: { ...stats.knowledge, new_candidates_this_week: 'unknown' }
    }).success
  ).toBe(false)
})

it('refreshes only the list and clears only the applied selection after a later batch failure', async () => {
  const first = knowledgeRowFixture()
  const second = {
    ...first,
    id: 'k-fedcba9876543210',
    title: 'Second source',
    source_revision: 'b'.repeat(64),
    source_metadata: { ...first.source_metadata, id: 'k-fedcba9876543210', title: 'Second source' }
  }
  const list = vi
    .fn()
    .mockResolvedValueOnce({
      ok: true,
      kind: 'reviews',
      value: { items: [first, second], cursor: null }
    })
    .mockResolvedValue({ ok: true, kind: 'reviews', value: { items: [second], cursor: null } })
  const load = vi.fn()
  const approvalRef = 'studio://approval/original/second'
  const cause = { ok: true, status: 'declined', applied: false, approvalRef, result: null }
  const callback = vi.fn(async (request: { knowledgeId: string }) => {
    if (request.knowledgeId === second.id) {
      throw new Error(`The review was declined. ${approvalRef}`, { cause })
    }
  })
  render(
    <StudioKnowledgePage provider={{ read: list, loadDetail: load }} onRequestApproval={callback} />
  )
  await screen.findByText(second.title)
  fireEvent.click(screen.getByRole('checkbox', { name: `Select knowledge: ${first.title}` }))
  fireEvent.click(screen.getByRole('checkbox', { name: `Select knowledge: ${second.title}` }))
  fireEvent.click(screen.getByRole('button', { name: 'Approve selected' }))
  await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
  expect(await screen.findByText(`The review was declined. ${approvalRef}`)).toBeTruthy()
  expect(
    screen
      .getByRole('checkbox', { name: `Select knowledge: ${second.title}` })
      .getAttribute('aria-checked')
  ).toBe('true')
  expect(screen.queryByRole('checkbox', { name: `Select knowledge: ${first.title}` })).toBeNull()
  expect(callback.mock.calls.map(([request]) => request.knowledgeId)).toEqual([first.id, second.id])
  expect(load).not.toHaveBeenCalled()
})
