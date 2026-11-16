import { knowledgeRowFixture } from './knowledge-source.fixtures'
// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { StudioKnowledgePage } from './StudioKnowledgePage'
import type { StudioKnowledgeApi } from '../../../../shared/studio-knowledge'
vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
const original = window.api
const read = vi.fn<StudioKnowledgeApi['read']>()
const entry = knowledgeRowFixture()
afterEach(() => {
  cleanup()
  read.mockReset()
  Object.defineProperty(window, 'api', { configurable: true, value: original })
})
function setup() {
  Object.defineProperty(window, 'api', { configurable: true, value: { studioKnowledge: { read } } })
}
it('shows the required tab order and disables approval while the WP16 callback is absent', async () => {
  setup()
  read.mockResolvedValue({ ok: true, kind: 'reviews', value: { items: [entry], cursor: null } })
  render(<StudioKnowledgePage />)
  expect(screen.getAllByRole('tab').map((e) => e.textContent)).toEqual([
    'Pending review',
    'Knowledge',
    'Runtime status'
  ])
  await screen.findByText(entry.title)
  expect(
    screen.getByRole('button', { name: 'Approve · Integration pending' }).hasAttribute('disabled')
  ).toBe(true)
  expect(
    screen.getByRole('button', { name: 'Retire · Integration pending' }).hasAttribute('disabled')
  ).toBe(true)
})
it('submits an original knowledge reference through the callback and keeps source status unchanged', async () => {
  setup()
  read.mockResolvedValue({ ok: true, kind: 'reviews', value: { items: [entry], cursor: null } })
  const approve = vi.fn(async () => undefined)
  render(<StudioKnowledgePage onRequestApproval={approve} />)
  await screen.findByText(entry.title)
  fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
  await waitFor(() =>
    expect(approve).toHaveBeenCalledWith({
      knowledgeId: entry.id,
      sourceRevision: entry.source_revision,
      status: 'active',
      sourceSnapshot: expect.objectContaining({
        id: entry.id,
        body: entry.body,
        source_metadata: entry.source_metadata,
        source_revision: entry.source_revision
      })
    })
  )
  expect(await screen.findByText('Submitted to knowledge promotion approval')).toBeTruthy()
  expect(screen.getByText(entry.title)).toBeTruthy()
})
it('shows owner failures separately from empty data and can retry', async () => {
  setup()
  read
    .mockResolvedValueOnce({ ok: false, error: 'unavailable' })
    .mockResolvedValue({ ok: true, kind: 'reviews', value: { items: [], cursor: null } })
  render(<StudioKnowledgePage />)
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(screen.queryByText('No matching knowledge')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(await screen.findByText('No matching knowledge')).toBeTruthy()
})
it('ignores a late response after changing tabs', async () => {
  setup()
  const pending: { resolve?: (reply: Awaited<ReturnType<StudioKnowledgeApi['read']>>) => void } = {}
  read.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        pending.resolve = resolve
      })
  )
  read.mockResolvedValue({
    ok: true,
    kind: 'knowledge',
    value: { items: [{ ...entry, id: 'K2', title: 'Current knowledge' }], cursor: null }
  })
  render(<StudioKnowledgePage />)
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Knowledge' }), { button: 0, ctrlKey: false })
  await screen.findByText('Current knowledge')
  pending.resolve?.({ ok: true, kind: 'reviews', value: { items: [entry], cursor: null } })
  await waitFor(() => expect(screen.getByText('Current knowledge')).toBeTruthy())
  expect(screen.queryByText(entry.title)).toBeNull()
})

it('keeps missing formal content and an unpublished source opener visibly unavailable', async () => {
  setup()
  read.mockResolvedValue({
    ok: true,
    kind: 'knowledge',
    value: {
      items: [{ ...entry, body: undefined, link: 'obsidian://open?vault=fixture&file=Knowledge' }],
      cursor: null
    }
  })
  render(<StudioKnowledgePage />)
  await screen.findByText(entry.title)
  expect(screen.getByRole('button', { name: 'Open in Obsidian' }).hasAttribute('disabled')).toBe(
    true
  )
  fireEvent.click(screen.getByRole('button', { name: 'Read content' }))
  expect(await screen.findByRole('dialog')).toBeTruthy()
  expect(
    await screen.findByText('Knowledge source is unavailable. Retry to read current data.')
  ).toBeTruthy()
})
