// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n/i18n'
import type { StudioWorkflowNodeHistoryResponse } from '../../../../shared/studio-workflow-node-history'
import { WorkflowNodeHistorySheet } from './WorkflowNodeHistorySheet'
const request = { ticketId: 'ticket', runId: 'run', nodeId: 'node' }
const original: StudioWorkflowNodeHistoryResponse = {
  available: true,
  ...request,
  source: {
    binding: {
      agent: 'claude',
      sessionId: 'isolated-child',
      managedAgentId: 'managed',
      sourceSessionId: 'original-parent',
      agentInstanceId: 'original-instance'
    },
    workspaceId: 'workspace',
    executionHostId: 'local'
  },
  messages: [
    {
      id: 'message',
      role: 'assistant',
      blocks: [{ type: 'text', text: 'Actual isolated output' }],
      timestamp: null,
      source: 'transcript'
    }
  ]
}
const read = vi.fn(async (): Promise<StudioWorkflowNodeHistoryResponse> => original)
const resume = vi.fn()
const send = vi.fn()
beforeEach(async () => {
  vi.clearAllMocks()
  read.mockResolvedValue(original)
  await i18n.changeLanguage('en')
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      studioDashboard: { getWorkflowNodeHistory: read },
      nativeChat: { readSession: resume, resume, send }
    }
  })
})
afterEach(cleanup)
it('uses only the strict source-bound history getter and original message viewer without adopting or resuming a child', async () => {
  render(<WorkflowNodeHistorySheet request={request} onClose={vi.fn()} />)
  await screen.findByText('Actual isolated output')
  expect(read).toHaveBeenCalledExactlyOnceWith(request)
  expect(screen.getByText('isolated-child')).toBeTruthy()
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(resume).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
})
it('keeps queued or unsupported source history unavailable with no generic session fallback', async () => {
  read.mockResolvedValueOnce({ available: false, reason: 'workflow_node_not_started' })
  render(<WorkflowNodeHistorySheet request={request} onClose={vi.fn()} />)
  await screen.findByText('This original node has no confirmed session yet.')
  expect(screen.queryByText('Actual isolated output')).toBeNull()
  expect(resume).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
})
it('rejects a mismatched returned source instead of displaying another run history', async () => {
  read.mockResolvedValueOnce({ ...original, runId: 'other-run' })
  render(<WorkflowNodeHistorySheet request={request} onClose={vi.fn()} />)
  await screen.findByText('The original session history source changed.')
  expect(screen.queryByText('Actual isolated output')).toBeNull()
})
