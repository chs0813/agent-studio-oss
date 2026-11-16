import { expect, it } from 'vitest'
import { reviewCanaryRoster } from './native-workflow-review-canary-roster'

const input = {
  profile: {
    managedAgentInstances: [
      { id: 'coordinator', system: 'codex', displayName: 'Coordinator', createdAt: 'original' },
      { id: 'executor', system: 'codex', displayName: 'Executor', createdAt: 'original' },
      { id: 'reviewer', system: 'grok', displayName: 'Reviewer', createdAt: 'original' }
    ]
  },
  coordinatorId: 'coordinator',
  executorId: 'executor',
  reviewerId: 'reviewer',
  workspaceWrite: true
}
it('preserves existing identity and configuration', () => {
  const roster = reviewCanaryRoster(input)
  expect([...roster.keys()]).toEqual(['coordinator', 'executor', 'reviewer'])
  expect(roster.get('reviewer')).toEqual(input.profile.managedAgentInstances[2])
})
it('rejects missing, shared and wrong-system test identities', () => {
  expect(() => reviewCanaryRoster({ ...input, coordinatorId: 'missing' })).toThrow('missing')
  expect(() => reviewCanaryRoster({ ...input, executorId: 'coordinator' })).toThrow('distinct')
  expect(() =>
    reviewCanaryRoster({ ...input, coordinatorId: 'reviewer', reviewerId: 'coordinator' })
  ).toThrow('wrong system')
})
it('does not loosen an existing Codex read-only policy', () => {
  const profile = {
    managedAgentInstances: input.profile.managedAgentInstances.map((agent) => ({
      ...agent,
      ...(agent.id === 'executor' ? { codexSandboxMode: 'read-only' } : {})
    }))
  }
  expect(() => reviewCanaryRoster({ ...input, profile })).toThrow('sandbox')
  expect(
    reviewCanaryRoster({ ...input, profile, workspaceWrite: false }).get('executor')
      ?.codexSandboxMode
  ).toBe('read-only')
})
