// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { N8nEngineApi } from '../../../../shared/workflow-n8n-engine-types'
import type { N8nExecutionControls } from '../../../../shared/workflow-n8n-execution-controls'
import { N8nExecutionControlsDialog } from './N8nExecutionControlsDialog'

vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
afterEach(cleanup)
function fixture() {
  const controls: N8nExecutionControls = {
    execution: {
      id: 'run',
      workflowId: 'flow',
      status: 'waiting',
      mode: 'manual',
      startedAt: null,
      stoppedAt: null
    },
    businessApproval: true,
    businessApprovalRef: `sha256:${'a'.repeat(64)}`,
    nativeTask: { state: 'known', id: 'item', managedAgentId: 'existing', status: 'completed' },
    cancellationPending: false
  }
  const getExecutionControls = vi.fn(async () => controls)
  const decideExecution = vi.fn<N8nEngineApi['decideExecution']>().mockResolvedValue(controls)
  const cancelExecution = vi.fn<N8nEngineApi['cancelExecution']>().mockResolvedValue(controls)
  const retryExecution = vi
    .fn<N8nEngineApi['retryExecution']>()
    .mockResolvedValue({ ...controls.execution, id: 'retry' })
  const onChanged = vi.fn()
  const reviewOriginal = vi.fn()
  const onClosed = vi.fn()
  render(
    <N8nExecutionControlsDialog
      api={{ getExecutionControls, decideExecution, cancelExecution, retryExecution }}
      run={controls.execution}
      onChanged={onChanged}
      reviewOriginal={reviewOriginal}
      onClosed={onClosed}
    />
  )
  fireEvent.click(screen.getByRole('button', { name: 'Execution controls' }))
  return {
    controls,
    getExecutionControls,
    decideExecution,
    cancelExecution,
    retryExecution,
    onChanged,
    reviewOriginal,
    onClosed
  }
}
describe('n8n execution controls UI', () => {
  it('only offers source-supported decisions and displays verified previous notes', async () => {
    const f = fixture()
    f.controls.businessApprovalDecisions = ['approved', 'revise']
    f.controls.businessApprovalPreviousNotes = 'Original human feedback'
    const revise = await screen.findByRole('button', { name: 'Request changes' })
    expect(screen.queryByRole('button', { name: 'Reject business result' })).toBeNull()
    expect(screen.getByText(/Original human feedback/)).toBeTruthy()
    fireEvent.change(screen.getByRole('textbox', { name: 'Review notes (optional)' }), {
      target: { value: 'Next literal notes' }
    })
    fireEvent.click(revise)
    await waitFor(() =>
      expect(f.decideExecution).toHaveBeenCalledWith(
        'run',
        'revise',
        f.controls.businessApprovalRef,
        'Next literal notes'
      )
    )
  })
  it('submits review notes only with the checkpoint shown when they were written', async () => {
    const f = fixture()
    const notes = '第2场保持原镜头。\n{{ not an expression }}'
    const input = await screen.findByRole('textbox', { name: 'Review notes (optional)' })
    fireEvent.change(input, { target: { value: notes } })
    fireEvent.click(screen.getByRole('button', { name: 'Approve business result' }))
    await waitFor(() =>
      expect(f.decideExecution).toHaveBeenCalledWith(
        'run',
        'approved',
        f.controls.businessApprovalRef,
        notes
      )
    )
    f.getExecutionControls.mockResolvedValue({
      ...f.controls,
      businessApprovalRef: `sha256:${'b'.repeat(64)}`
    })
    fireEvent.click(screen.getByRole('button', { name: 'Refresh execution state' }))
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Review notes (optional)' })).toHaveProperty(
        'value',
        ''
      )
    )
  })
  it('requires a current checkpoint reference without inventing one for an older response', async () => {
    const f = fixture()
    delete f.controls.businessApprovalRef
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Approve business result' })).toHaveProperty(
        'disabled',
        true
      )
    )
    expect(screen.getByRole('status').textContent).toContain(
      'Refresh or open the original execution details'
    )
    expect(screen.getByRole('button', { name: 'Reject business result' })).toHaveProperty(
      'disabled',
      true
    )
    expect(f.decideExecution).not.toHaveBeenCalled()
  })
  it('shows the original stage confirmation prompt before the human decision', async () => {
    const f = fixture()
    const prompt = 'Confirm the saved design table before scaffolding.'
    f.controls.businessApprovalPrompt = prompt
    await waitFor(() => expect(screen.getByText(prompt)).toBeTruthy())
    expect(f.decideExecution).not.toHaveBeenCalled()
  })
  it('shows each actual Agent stage and keeps retry disabled when the later task is live', async () => {
    const f = fixture()
    f.controls.execution.status = 'error'
    f.controls.businessApproval = false
    f.controls.nativeTasks = [
      {
        identityKey: 'draft',
        nodeId: 'draft',
        managedAgentId: 'writer',
        task: f.controls.nativeTask
      },
      {
        identityKey: 'review',
        nodeId: 'review',
        managedAgentId: 'reviewer',
        task: {
          state: 'known',
          id: 'review-item',
          managedAgentId: 'reviewer',
          status: 'working'
        }
      }
    ]
    await screen.findByText('writer · draft: completed')
    expect(screen.getByText('reviewer · review: working')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Retry original workflow' })).toHaveProperty(
      'disabled',
      true
    )
    expect(screen.getByRole('button', { name: 'Cancel execution' })).toHaveProperty(
      'disabled',
      false
    )
  })
  it('shows a later unreachable task without allowing the first completed receipt to enable controls', async () => {
    const f = fixture()
    f.controls.execution.status = 'error'
    f.controls.nativeTasks = [
      {
        identityKey: 'draft',
        nodeId: 'draft',
        managedAgentId: 'writer',
        task: f.controls.nativeTask
      },
      {
        identityKey: 'review',
        nodeId: 'review',
        managedAgentId: 'reviewer',
        task: { state: 'unverifiable' }
      }
    ]
    await screen.findByText('reviewer · review: unverifiable')
    expect(screen.getByText(/This is not an exit receipt/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Retry original workflow' })).toHaveProperty(
      'disabled',
      true
    )
    expect(screen.getByRole('button', { name: 'Cancel execution' })).toHaveProperty(
      'disabled',
      true
    )
  })
  it.each(['queued', 'dispatching', 'submitted', 'working'] as const)(
    'allows canceling a %s native task after the workflow has errored',
    async (status) => {
      const f = fixture()
      f.controls.execution.status = 'error'
      f.controls.businessApproval = false
      f.controls.nativeTask = { state: 'known', id: 'item', managedAgentId: 'existing', status }
      await screen.findByText('Workflow status: error')
      expect(screen.getByRole('button', { name: 'Cancel execution' })).toHaveProperty(
        'disabled',
        false
      )
      fireEvent.click(screen.getByRole('button', { name: 'Cancel execution' }))
      await waitFor(() => expect(f.cancelExecution).toHaveBeenCalledWith('run'))
      expect(f.retryExecution).not.toHaveBeenCalled()
    }
  )
  it.each(['unknown', 'unverifiable', 'completed', 'interrupted', 'cancelled', 'failed'] as const)(
    'disables cancellation after workflow error for a %s native task',
    async (status) => {
      const f = fixture()
      f.controls.execution.status = 'error'
      f.controls.businessApproval = false
      f.controls.nativeTask =
        status === 'unverifiable'
          ? { state: 'unverifiable' }
          : { state: 'known', id: 'item', managedAgentId: 'existing', status }
      await screen.findByText('Workflow status: error')
      expect(screen.getByRole('button', { name: 'Cancel execution' })).toHaveProperty(
        'disabled',
        true
      )
      expect(f.cancelExecution).not.toHaveBeenCalled()
    }
  )
  it('keeps the dialog open while cancellation is pending and permits closing after the receipt', async () => {
    const f = fixture()
    await screen.findByText('Workflow status: waiting')
    let resolveCancel: ((controls: N8nExecutionControls) => void) | undefined
    f.cancelExecution.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCancel = resolve
        })
    )
    fireEvent.click(screen.getByRole('button', { name: 'Cancel execution' }))
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(f.onClosed).not.toHaveBeenCalled()
    resolveCancel?.(f.controls)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Refresh execution state' })).toHaveProperty(
        'disabled',
        false
      )
    )
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(f.onClosed).toHaveBeenCalledExactlyOnceWith()
  })
  it.each(['unverifiable', 'unknown', 'working', 'submitted', 'queued'] as const)(
    'disables retry when native state is %s even though n8n reported an error',
    async (status) => {
      const f = fixture()
      f.controls.execution.status = 'error'
      f.controls.businessApproval = false
      f.controls.nativeTask =
        status === 'unverifiable'
          ? { state: 'unverifiable' }
          : { state: 'known', id: 'item', managedAgentId: 'existing', status }
      await screen.findByText('Workflow status: error')
      expect(screen.getByRole('button', { name: 'Retry original workflow' })).toHaveProperty(
        'disabled',
        true
      )
      expect(f.retryExecution).not.toHaveBeenCalled()
    }
  )
  it('keeps refresh, cancellation, decision and result navigation on the new execution after retry', async () => {
    const f = fixture()
    f.controls.execution.status = 'error'
    f.controls.businessApproval = false
    await screen.findByText('Workflow status: error')
    const retryControls: N8nExecutionControls = {
      ...f.controls,
      execution: { ...f.controls.execution, id: 'retry', status: 'waiting' },
      businessApproval: true
    }
    f.getExecutionControls.mockResolvedValue(retryControls)
    f.decideExecution.mockResolvedValue(retryControls)
    f.cancelExecution.mockResolvedValue(retryControls)
    fireEvent.click(screen.getByRole('button', { name: 'Retry original workflow' }))
    await screen.findByText('Workflow status: waiting')
    fireEvent.click(screen.getByRole('button', { name: 'Refresh execution state' }))
    await waitFor(() => expect(f.getExecutionControls).toHaveBeenLastCalledWith('retry'))
    fireEvent.click(await screen.findByRole('button', { name: 'Approve business result' }))
    await waitFor(() =>
      expect(f.decideExecution).toHaveBeenLastCalledWith(
        'retry',
        'approved',
        f.controls.businessApprovalRef,
        undefined
      )
    )
    fireEvent.click(screen.getByRole('button', { name: 'Cancel execution' }))
    await waitFor(() => expect(f.cancelExecution).toHaveBeenLastCalledWith('retry'))
    expect(screen.getByRole('heading', { name: 'Execution controls #retry' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Review original execution result' }))
    expect(f.reviewOriginal).toHaveBeenCalledWith(retryControls.execution)
  })
  it('retains the accepted retry identity when its first read fails and refreshes that new execution', async () => {
    const f = fixture()
    f.controls.execution.status = 'error'
    f.controls.businessApproval = false
    await screen.findByText('Workflow status: error')
    f.getExecutionControls.mockRejectedValueOnce(new Error('temporary read failure'))
    fireEvent.click(screen.getByRole('button', { name: 'Retry original workflow' }))
    await screen.findByRole('alert')
    expect(screen.getByRole('heading', { name: 'Execution controls #retry' })).toBeTruthy()
    f.getExecutionControls.mockResolvedValue({
      ...f.controls,
      execution: { ...f.controls.execution, id: 'retry' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Refresh execution state' }))
    await screen.findByText('Workflow status: error')
    expect(f.getExecutionControls).toHaveBeenLastCalledWith('retry')
    expect(f.retryExecution).toHaveBeenCalledTimes(1)
  })
  it.each(['approved', 'rejected'] as const)(
    'sends explicit %s business decisions and displays the actual returned status',
    async (decision) => {
      const f = fixture()
      await screen.findByText('Workflow status: waiting')
      fireEvent.click(
        screen.getByRole('button', {
          name: decision === 'approved' ? 'Approve business result' : 'Reject business result'
        })
      )
      await waitFor(() =>
        expect(f.decideExecution).toHaveBeenCalledWith(
          'run',
          decision,
          f.controls.businessApprovalRef,
          undefined
        )
      )
      await waitFor(() => expect(f.onChanged).toHaveBeenCalled())
      expect(screen.getByText('Workflow status: waiting')).toBeTruthy()
      expect(f.cancelExecution).not.toHaveBeenCalled()
    }
  )
  it('displays pending native cancellation without replacing it with a canceled workflow', async () => {
    const f = fixture()
    await screen.findByText('Workflow status: waiting')
    f.cancelExecution.mockResolvedValue({
      ...f.controls,
      execution: { ...f.controls.execution, status: 'running' },
      businessApproval: false,
      cancellationPending: true,
      nativeTask: { state: 'known', id: 'item', managedAgentId: 'existing', status: 'working' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel execution' }))
    await screen.findByRole('status')
    expect(screen.getByText('Workflow status: running')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Cancel execution' }).hasAttribute('disabled')).toBe(
      true
    )
  })
  it('keeps unverifiable native state distinct from exit and disables cancellation', async () => {
    const f = fixture()
    f.controls.nativeTask = { state: 'unverifiable' }
    await screen.findByRole('status')
    expect(screen.getByRole('button', { name: 'Cancel execution' }).hasAttribute('disabled')).toBe(
      true
    )
    expect(f.cancelExecution).not.toHaveBeenCalled()
  })
  it('clears stale controls after a failed refresh without leaking private errors', async () => {
    const f = fixture()
    await screen.findByText('Workflow status: waiting')
    f.getExecutionControls.mockRejectedValueOnce(new Error('private signature or provider detail'))
    fireEvent.click(screen.getByRole('button', { name: 'Refresh execution state' }))
    await screen.findByRole('alert')
    expect(screen.queryByRole('button', { name: 'Approve business result' })).toBeNull()
    expect(screen.queryByText(/private signature/)).toBeNull()
  })
  it('retries the original definition and reads the new execution instead of resending an Agent task', async () => {
    const f = fixture()
    f.controls.execution.status = 'error'
    f.controls.businessApproval = false
    await screen.findByText('Workflow status: error')
    fireEvent.click(screen.getByRole('button', { name: 'Retry original workflow' }))
    await waitFor(() => expect(f.getExecutionControls).toHaveBeenCalledWith('retry'))
    expect(f.retryExecution).toHaveBeenCalledWith('run', false)
    expect(f.decideExecution).not.toHaveBeenCalled()
  })
})
