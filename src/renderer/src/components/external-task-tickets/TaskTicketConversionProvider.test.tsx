// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n/i18n'
import { TooltipProvider } from '../ui/tooltip'
import { externalSource } from './external-task-ticket.fixture'
import {
  ExternalTaskTicketAction,
  TaskTicketConversionProvider
} from './TaskTicketConversionProvider'
vi.mock('./ExternalTaskTicketDialog', () => ({
  ExternalTaskTicketDialog: ({ selection }: { selection: unknown }) => (
    <div data-testid="conversion-dialog">{JSON.stringify(selection)}</div>
  )
}))
beforeEach(async () => {
  await i18n.changeLanguage('en')
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { roomV2: { importExternalTaskTicket: vi.fn() } }
  })
})
afterEach(cleanup)
it('keeps unsupported viewers and incomplete original sources disabled', () => {
  const view = render(
    <TooltipProvider>
      <ExternalTaskTicketAction sourceContext={externalSource} item={{ kind: 'issue', id: '42' }} />
    </TooltipProvider>
  )
  expect(
    screen.getByRole('button', { name: 'Convert to work order' }).hasAttribute('disabled')
  ).toBe(true)
  view.rerender(
    <TooltipProvider>
      <TaskTicketConversionProvider>
        <ExternalTaskTicketAction sourceContext={null} item={{ kind: 'issue', id: '42' }} />
      </TaskTicketConversionProvider>
    </TooltipProvider>
  )
  expect(
    screen.getByRole('button', { name: 'Convert to work order' }).hasAttribute('disabled')
  ).toBe(true)
  expect(screen.queryByTestId('conversion-dialog')).toBeNull()
})
it('passes the full original context and item to one Tasks-owned dialog', () => {
  render(
    <TooltipProvider>
      <TaskTicketConversionProvider>
        <ExternalTaskTicketAction
          sourceContext={externalSource}
          item={{ kind: 'pull_request', id: '42' }}
        />
      </TaskTicketConversionProvider>
    </TooltipProvider>
  )
  fireEvent.click(screen.getByRole('button', { name: 'Convert to work order' }))
  expect(screen.getAllByTestId('conversion-dialog')).toHaveLength(1)
  expect(JSON.parse(screen.getByTestId('conversion-dialog').textContent ?? '{}')).toEqual({
    sourceContext: externalSource,
    item: { kind: 'pull_request', id: '42' }
  })
})
