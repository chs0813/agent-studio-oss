import { describe, expect, it, vi } from 'vitest'
import { verifyN8nAutomationOrigin } from './n8n-automation-origin'

const origin = { intentId: 'automation-run', workflowId: 'flow', versionId: 'version' }
const request = {
  executionId: '17',
  engineConnectionId: 'n8n-tag:original',
  nodeId: 'agent',
  requestId: 'first',
  managedAgentId: 'existing',
  text: 'Task',
  automationOrigin: origin
}
const snapshot = {
  id: '17',
  workflowId: 'flow',
  workflowVersionId: 'version',
  status: 'running',
  data: {
    resultData: {
      runData: { Start: [{ data: { main: [[{ json: { body: { studioAutomation: origin } } }]] } }] }
    }
  }
}
describe('n8n automation admission', () => {
  it.each(['success', 'error', 'canceled', 'crashed', 'unknown'])(
    'refuses an execution that is no longer live: %s',
    async (status) => {
      await expect(
        verifyN8nAutomationOrigin(request, 'n8n-tag:original', async () => ({
          ...snapshot,
          status
        }))
      ).rejects.toThrow('n8n_automation_execution_not_live')
    }
  )
  it('verifies original protected execution data before native submission', async () => {
    const read = vi.fn(async () => snapshot)
    await expect(
      verifyN8nAutomationOrigin(request, 'n8n-tag:original', read)
    ).resolves.toBeUndefined()
    expect(read).toHaveBeenCalledWith('17')
  })
  it('refuses actual republishing races, forged intent and another service', async () => {
    await expect(
      verifyN8nAutomationOrigin(request, 'n8n-tag:original', async () => ({
        ...snapshot,
        workflowVersionId: 'new-version'
      }))
    ).rejects.toThrow('n8n_automation_execution_mismatch')
    await expect(
      verifyN8nAutomationOrigin(
        { ...request, automationOrigin: { ...origin, intentId: 'forged' } },
        'n8n-tag:original',
        async () => snapshot
      )
    ).rejects.toThrow('n8n_automation_execution_mismatch')
    const read = vi.fn(async () => snapshot)
    await expect(verifyN8nAutomationOrigin(request, 'n8n-tag:another', read)).rejects.toThrow(
      'n8n_automation_engine_changed'
    )
    expect(read).not.toHaveBeenCalled()
  })
})
