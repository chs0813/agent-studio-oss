import { expect, it, vi } from 'vitest'
import { easelApprovedDesignFixture } from './n8n-easel-approved-design.fixture'
import { readN8nRetryReviewedStageContext } from './n8n-reviewed-stage-context'

async function fixture() {
  const f = await easelApprovedDesignFixture()
  f.execution.workflowData.connections = f.converted.draft.connections
  f.execution.workflowData.settings = f.converted.draft.settings
  const retry = structuredClone(f.execution)
  retry.id = '15'
  retry.retryOf = f.execution.id
  retry.workflowVersionId = null
  const launch = { ...f.launch, executionId: retry.id }
  const client = {
    getExecutionSnapshot: vi.fn(async (id: string) => {
      if (id === f.execution.id) {
        return f.execution
      }
      throw new Error('fixture_execution_missing')
    })
  }
  return { ...f, retry, launch, client }
}

it('reads the original approved owner frame preserved in a native n8n retry', async () => {
  const f = await fixture()
  await expect(
    readN8nRetryReviewedStageContext(
      f.client,
      f.launch,
      f.retry,
      'design-table',
      'design-table: Human approval',
      0
    )
  ).resolves.toMatchObject({
    approvalRef: f.feedback.approvalRef,
    decision: 'approved',
    notes: f.feedback.notes,
    receipt: { executionId: f.execution.id, nodeId: 'design-table' }
  })
})

it.each(['answer', 'receipt', 'foreign-parent'])(
  'refuses a changed cached %s while retaining the original approval owner',
  async (change) => {
    const f = await fixture()
    const data = f.retry.data?.resultData.runData
    if (!data) {
      throw new Error('fixture_frames_missing')
    }
    if (change === 'answer') {
      const frame = data['design-table: Human approval'][0].data?.main[0]?.[0]
      if (!frame) {
        throw new Error('fixture_answer_missing')
      }
      frame.json = { body: { ...f.feedback, notes: 'Unapproved replacement feedback' } }
    }
    if (change === 'receipt') {
      const frame = data['design-table: Read native output'][0].data?.main[0]?.[0]
      if (!frame) {
        throw new Error('fixture_receipt_missing')
      }
      frame.json = { output: { ...f.receipt, nodeId: 'design-table', queueItemId: 'changed' } }
    }
    if (change === 'foreign-parent') {
      f.execution.workflowId = 'foreign-workflow'
    }
    await expect(
      readN8nRetryReviewedStageContext(
        f.client,
        f.launch,
        f.retry,
        'design-table',
        'design-table: Human approval',
        0
      )
    ).rejects.toThrow(/n8n_.*(mismatch|unverifiable)/)
  }
)
