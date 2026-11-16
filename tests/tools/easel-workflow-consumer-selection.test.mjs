import assert from 'node:assert/strict'
import { test } from 'node:test'

const selection = () => import('../../config/scripts/easel-workflow-consumer-selection.mjs')

test('new Easel workflow qualification uses n8n when no override is supplied', async () => {
  const { resolveEaselWorkflowConsumer } = await selection()
  assert.equal(resolveEaselWorkflowConsumer(undefined), 'n8n')
})

test('retired legacy qualification refuses new admission before any App launch', async () => {
  const { resolveEaselWorkflowConsumer } = await selection()
  assert.throws(
    () => resolveEaselWorkflowConsumer('native_v2'),
    /easel_workflow_native_v2_admission_retired/
  )
  assert.equal(resolveEaselWorkflowConsumer('n8n'), 'n8n')
})

test('invalid configuration fails before admission instead of falling back to another engine', async () => {
  const { resolveEaselWorkflowConsumer } = await selection()
  for (const value of ['', 'N8N', 'native', 'n8n ', 'unavailable']) {
    assert.throws(() => resolveEaselWorkflowConsumer(value), /Unknown Easel Workflow consumer/)
  }
})
