// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type {
  N8nTemplateMigrationApi,
  N8nTemplatePreview
} from '../../../../shared/workflow-n8n-template-migration'
import { N8nTemplateMigrationDialog } from './N8nTemplateMigrationDialog'

vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback
}))
afterEach(cleanup)
function fixture() {
  const preview: N8nTemplatePreview = {
    connectionId: '00000000-0000-4000-8000-000000000001',
    workflowId: 'original',
    name: 'Original',
    sourceVersionId: '11111111-1111-4111-8111-111111111111',
    sourceHash: `sha256:${'a'.repeat(64)}`,
    activeVersionId: '11111111-1111-4111-8111-111111111111',
    waits: [{ node: 'Await native receipt', seconds: 1 }],
    enableProgress: true
  }
  const api = {
    publishDraft: vi.fn<NonNullable<N8nTemplateMigrationApi['publishDraft']>>().mockResolvedValue({
      workflow: {
        id: 'original',
        name: 'Original',
        active: true,
        versionId: '22222222-2222-4222-8222-222222222222',
        activeVersionId: '22222222-2222-4222-8222-222222222222'
      }
    }),
    preview: vi.fn<N8nTemplateMigrationApi['preview']>().mockResolvedValue(preview),
    saveDraft: vi.fn<N8nTemplateMigrationApi['saveDraft']>().mockResolvedValue({
      workflow: {
        id: 'original',
        name: 'Original',
        active: true,
        versionId: '22222222-2222-4222-8222-222222222222',
        activeVersionId: preview.activeVersionId
      }
    })
  }
  const onSaved = vi.fn()
  const view = render(
    <N8nTemplateMigrationDialog
      api={api}
      connectionId={preview.connectionId}
      workflowId={preview.workflowId}
      onSaved={onSaved}
      onClose={vi.fn()}
    />
  )
  return { api, preview, view, onSaved }
}
it('previews one selected workflow and explicitly saves its original draft without publishing', async () => {
  const f = fixture()
  expect(f.api.saveDraft).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Check template' }))
  await screen.findByText('Await native receipt: 1 s → 65 s')
  fireEvent.click(screen.getByRole('button', { name: 'Save migration draft' }))
  await screen.findByText(
    'Migration draft saved. Check the template again to publish its exact version; update consumer bindings separately.'
  )
  expect(f.api.saveDraft).toHaveBeenCalledWith({
    connectionId: f.preview.connectionId,
    workflowId: 'original',
    sourceVersionId: f.preview.sourceVersionId,
    sourceHash: f.preview.sourceHash
  })
  expect(f.onSaved).toHaveBeenCalledTimes(1)
  expect(
    screen.getByRole('button', { name: 'Save migration draft' }).hasAttribute('disabled')
  ).toBe(true)
})

it('requires a fresh durable draft preview before publishing its exact version', async () => {
  const f = fixture()
  const ready = {
    ...f.preview,
    sourceVersionId: '22222222-2222-4222-8222-222222222222',
    active: true,
    waits: [],
    enableProgress: false
  }
  f.api.preview.mockResolvedValueOnce(f.preview).mockResolvedValue(ready)
  fireEvent.click(screen.getByRole('button', { name: 'Check template' }))
  await screen.findByText('Await native receipt: 1 s → 65 s')
  expect(
    screen.getByRole('button', { name: 'Publish checked version' }).hasAttribute('disabled')
  ).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Save migration draft' }))
  await screen.findByRole('status')
  fireEvent.click(screen.getByRole('button', { name: 'Check template' }))
  await screen.findByText('The template already uses persistent waits and execution progress.')
  fireEvent.click(screen.getByRole('button', { name: 'Publish checked version' }))
  await screen.findByText(
    'The original n8n service accepted this version for publication. Confirm its live publication status in the n8n editor before updating consumer bindings. Running executions keep their original version.'
  )
  expect(f.api.publishDraft).toHaveBeenCalledExactlyOnceWith({
    connectionId: ready.connectionId,
    workflowId: ready.workflowId,
    sourceVersionId: ready.sourceVersionId,
    sourceHash: ready.sourceHash
  })
})

it('reconciles an unknown publication request without claiming that the requested version is live', async () => {
  const f = fixture()
  const ready = {
    ...f.preview,
    sourceVersionId: '22222222-2222-4222-8222-222222222222',
    active: true,
    waits: [],
    enableProgress: false
  }
  f.api.preview
    .mockResolvedValueOnce(ready)
    .mockResolvedValue({ ...ready, activeVersionId: ready.sourceVersionId })
  f.api.publishDraft.mockRejectedValueOnce(new Error('n8n_engine_unreachable'))
  fireEvent.click(screen.getByRole('button', { name: 'Check template' }))
  await screen.findByText('The template already uses persistent waits and execution progress.')
  fireEvent.click(screen.getByRole('button', { name: 'Publish checked version' }))
  await screen.findByRole('alert')
  fireEvent.click(screen.getByRole('button', { name: 'Check template' }))
  await screen.findByText(
    'The original n8n service accepted this version for publication. Confirm its live publication status in the n8n editor before updating consumer bindings. Running executions keep their original version.'
  )
  expect(f.api.publishDraft).toHaveBeenCalledTimes(1)
  expect(
    screen.getByRole('button', { name: 'Publish checked version' }).hasAttribute('disabled')
  ).toBe(true)
})
it('clears a rejected preview and does not retry an uncertain save automatically', async () => {
  const f = fixture()
  fireEvent.click(screen.getByRole('button', { name: 'Check template' }))
  await screen.findByText('Await native receipt: 1 s → 65 s')
  f.api.saveDraft.mockRejectedValueOnce(new Error('n8n_template_saved_state_unverified'))
  fireEvent.click(screen.getByRole('button', { name: 'Save migration draft' }))
  expect((await screen.findByRole('alert')).textContent).toContain(
    'Check the original workflow in n8n'
  )
  expect(f.api.saveDraft).toHaveBeenCalledTimes(1)
  expect(f.onSaved).not.toHaveBeenCalled()
  expect(screen.queryByText('Await native receipt: 1 s → 65 s')).toBeNull()
})
it('does not offer saving when the existing host lacks migration capability', () => {
  render(
    <N8nTemplateMigrationDialog
      connectionId="00000000-0000-4000-8000-000000000001"
      workflowId="original"
      onSaved={vi.fn()}
      onClose={vi.fn()}
    />
  )
  expect(screen.getByRole('alert').textContent).toContain('unavailable')
  expect(screen.getByRole('button', { name: 'Check template' }).hasAttribute('disabled')).toBe(true)
})

it('shows the exact applied version only after original live status confirms it', async () => {
  const f = fixture()
  f.api.preview.mockResolvedValue({
    ...f.preview,
    waits: [],
    enableProgress: false,
    active: true,
    publication: {
      status: 'published',
      liveVersionId: f.preview.sourceVersionId,
      pendingVersionId: null
    }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Check template' }))
  await screen.findByText(
    'The original n8n service confirms this exact version is applied. Consumer bindings can now be updated through the original automation owner.'
  )
  expect(f.api.publishDraft).not.toHaveBeenCalled()
})

it('keeps a requested version pending when the editor login is unavailable', async () => {
  const f = fixture()
  f.api.preview.mockResolvedValue({
    ...f.preview,
    waits: [],
    enableProgress: false,
    active: true,
    publication: { status: 'unverifiable', reason: 'login_required' }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Check template' }))
  await screen.findByText(
    'Sign in to the original n8n editor in Studio, then check again. The public API key is not an editor login.'
  )
  expect(
    screen.queryByText(
      'The original n8n service confirms this exact version is applied. Consumer bindings can now be updated through the original automation owner.'
    )
  ).toBeNull()
  expect(f.api.publishDraft).not.toHaveBeenCalled()
})
