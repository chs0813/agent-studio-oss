import { describe, expect, it, vi } from 'vitest'
import { emptyDirectoryGovernance } from '../../src/shared/managed-agent-directory-types'
import { businessExecutorReceiptPrompt } from './studio-organization-business-role-prompt'

describe('business original native receipt prompt', () => {
  it('includes the original assigned Hermes duties without recording or changing them', () => {
    const record = vi.fn()
    const store = {
      getManagedAgentInstances: () => [{ id: 'executor', system: 'hermes' }],
      getManagedAgentDirectory: () => ({
        ...emptyDirectoryGovernance(),
        projects: [{ id: 'project', displayName: 'Original project' }],
        profiles: [
          {
            agentId: 'executor',
            revision: 1,
            assignments: [
              {
                projectId: 'project',
                roleIds: [],
                responsibilities: 'Original duties'
              }
            ]
          }
        ]
      }),
      recordManagedAgentTemplateApplication: record
    }
    const prompt = businessExecutorReceiptPrompt(
      { agent: 'hermes', sessionId: 'original', managedAgentId: 'executor' },
      'Original task',
      store
    )
    expect(prompt).toContain('Project: Original project')
    expect(prompt).toContain('Agent responsibilities: Original duties')
    expect(prompt).toContain('End of role context.\n\nOriginal task')
    expect(record).not.toHaveBeenCalled()
    expect(
      businessExecutorReceiptPrompt(
        { agent: 'codex', sessionId: 'original' },
        'Original task',
        store
      )
    ).toBe('Original task')
  })
})
