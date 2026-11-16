import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerStudioWorkflows } from './studio-workflow-registration'
import { setStudioWorkflowRunner, studioWorkflowRunner } from './studio-workflow-runner'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host'

afterEach(() => setStudioWorkflowRunner(null))

const automation = (id: string, n8n: boolean) => ({
  id,
  name: id,
  enabled: true,
  rrule: '0 9 * * 1',
  workflowRef: n8n
    ? {
        workflowId: 'wf',
        version: '6f1c2b8e-1d2a-4c3b-9e4f-5a6b7c8d9e0f',
        executionAuthority: 'n8n' as const,
        engineConnectionId: 'local',
        webhookPath: 'studio-automation-wf'
      }
    : null
})

describe('n8n workflows for department managers', () => {
  it('reads logical project ownership without loading run history or treating legacy repo ids as projects', () => {
    const logical = {
      ...automation('logical', true),
      projectId: 'legacy-repo',
      runContext: {
        kind: 'workspace-run' as const,
        projectId: 'logical-project',
        repoId: 'repo',
        hostId: LOCAL_EXECUTION_HOST_ID,
        projectHostSetupId: 'setup',
        path: '/workspace'
      }
    }
    const legacy = { ...automation('legacy', true), projectId: 'legacy-repo' }
    const runs = vi.fn(() => [])
    registerStudioWorkflows(
      {
        listAutomations: () => [logical, legacy, automation('prompt', false)],
        listAutomationRuns: runs
      },
      async () => ({ id: 'run', status: 'dispatched' })
    )
    const runner = studioWorkflowRunner()
    expect(runner?.projectFor?.('logical')).toBe('logical-project')
    expect(runner?.projectFor?.('legacy')).toBeNull()
    expect(runner?.projectFor?.('prompt')).toBeNull()
    expect(runner?.projectFor?.('missing')).toBeNull()
    logical.runContext.projectId = 'moved-project'
    expect(runner?.projectFor?.('logical')).toBe('moved-project')
    expect(runs).not.toHaveBeenCalled()
  })

  it('lists only n8n-bound automations and runs them through 自动化', async () => {
    const run = {
      id: 'run-1',
      automationId: 'wf-auto',
      status: 'dispatched' as const,
      createdAt: 5
    }
    const runNow = vi.fn(async () => run)
    registerStudioWorkflows(
      {
        listAutomations: () => [automation('wf-auto', true), automation('prompt', false)],
        listAutomationRuns: () => [run]
      },
      runNow
    )
    const runner = studioWorkflowRunner()!
    expect(runner.list()).toEqual([
      {
        automationId: 'wf-auto',
        name: 'wf-auto',
        enabled: true,
        schedule: '0 9 * * 1',
        lastRun: { status: 'dispatched', at: 5 }
      }
    ])
    await expect(runner.run('prompt')).rejects.toThrow('studio_workflow_not_found')
    await expect(runner.run('wf-auto')).resolves.toEqual({ runId: 'run-1', status: 'dispatched' })
    expect(runNow).toHaveBeenCalledWith('wf-auto')
  })
})
