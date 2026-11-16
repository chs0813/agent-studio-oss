// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n/i18n'
import type { StudioExternalTaskSnapshot } from '../../../../shared/studio-external-task-ticket'
import { externalSource } from './external-task-ticket.fixture'
import { ExternalTaskWritebackForm } from './ExternalTaskWritebackForm'
const source: StudioExternalTaskSnapshot = {
  source: {
    kind: 'external_issue',
    context: externalSource,
    item: { kind: 'issue', id: '42' },
    url: 'https://git.example/issues/42',
    providerItemId: 'immutable'
  },
  title: 'Original',
  body: '',
  state: 'Open',
  stateId: 'open',
  stateOptions: [{ id: 'transition-17', name: 'Done', resultStateId: '10001' }],
  revision: '1',
  labels: [],
  comments: []
}
beforeEach(async () => {
  await i18n.changeLanguage('en')
})
afterEach(cleanup)
it('requests the original transition ID rather than a state label or resulting state ID', async () => {
  const request = vi.fn()
  render(<ExternalTaskWritebackForm source={source} disabled={false} onRequest={request} />)
  await userEvent.click(screen.getByRole('combobox', { name: 'External action' }))
  await userEvent.click(screen.getByRole('option', { name: 'Request external state change' }))
  await userEvent.click(screen.getByRole('combobox', { name: 'Original provider transition' }))
  await userEvent.click(screen.getByRole('option', { name: 'Done · 10001' }))
  await userEvent.click(screen.getByRole('button', { name: 'Request original approval' }))
  expect(request).toHaveBeenCalledExactlyOnceWith({ kind: 'set_state', stateId: 'transition-17' })
})
