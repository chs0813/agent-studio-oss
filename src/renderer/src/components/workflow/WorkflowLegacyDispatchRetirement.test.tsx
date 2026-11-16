// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n/i18n'
import { WorkflowLegacyHistoryPanel } from './WorkflowLegacyHistoryPanel'
beforeEach(async () => {
  await i18n.changeLanguage('en')
})
afterEach(cleanup)
it('does not present the retired Task Bus flag as native workflow execution availability', async () => {
  const list = vi.fn(async () => [])
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      workflow: { list, listV2: async () => [] },
      managedAgents: { list: async () => [] },
      taskBus: { list: async () => ({ enabled: true, dispatchEnabled: false, tasks: [] }) }
    }
  })
  render(<WorkflowLegacyHistoryPanel presentation="timeline" />)
  await waitFor(() => expect(list).toHaveBeenCalled())
  expect(screen.queryByText('Dispatch disabled')).toBeNull()
  expect(screen.queryByText('Dispatch enabled')).toBeNull()
})
