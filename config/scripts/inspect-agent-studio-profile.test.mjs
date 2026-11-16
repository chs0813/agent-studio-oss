import { describe, expect, it } from 'vitest'
import { inspectStudioProfile, summarizeStudioProfile } from './inspect-agent-studio-profile.mjs'

describe('read-only Studio profile inventory', () => {
  it('distinguishes missing, absent and empty collections', () => {
    expect(inspectStudioProfile('/nonexistent-studio-profile-inventory.json').status).toBe(
      'missing'
    )
    expect(summarizeStudioProfile({}).collections.workflowRuns).toEqual({
      status: 'absent',
      count: null
    })
    expect(summarizeStudioProfile({ workflowRuns: [] }).collections.workflowRuns).toMatchObject({
      status: 'present',
      count: 0
    })
  })
  it('reads the canonical managedAgentInstances field, never an invented alias', () => {
    const result = summarizeStudioProfile({
      managedAgents: [{ id: 'wrong' }],
      managedAgentInstances: [{ id: 'right' }]
    })
    expect(result.collections.managedAgentInstances.count).toBe(1)
    expect(
      summarizeStudioProfile({ managedAgents: [] }).collections.managedAgentInstances.status
    ).toBe('absent')
  })
  it('does not expose titles, prompts, paths or raw identities', () => {
    const result = summarizeStudioProfile({
      workflowRuns: [
        {
          workflowRunId: 'private-id',
          title: 'private-title',
          prompt: 'private-prompt',
          path: '/private-path'
        }
      ]
    })
    expect(JSON.stringify(result)).not.toContain('private')
    expect(result.collections.workflowRuns.identityDigest).toMatch(/^[a-f0-9]{64}$/)
  })
  it('compares identity sets independently of order without treating counts as identity equality', () => {
    const digest = (ids) =>
      summarizeStudioProfile({ workflowRuns: ids.map((workflowRunId) => ({ workflowRunId })) })
        .collections.workflowRuns.identityDigest
    expect(digest(['a', 'b'])).toBe(digest(['b', 'a']))
    expect(digest(['a', 'b'])).not.toBe(digest(['a', 'c']))
  })
  it('reports malformed data rather than manufacturing empty collections', () => {
    expect(summarizeStudioProfile(null).status).toBe('invalid_profile')
    expect(summarizeStudioProfile({ workflowRuns: {} }).collections.workflowRuns.status).toBe(
      'invalid_collection'
    )
    expect(summarizeStudioProfile({ workflowRuns: [null] }).collections.workflowRuns.status).toBe(
      'invalid_identity'
    )
  })
  it('includes task and run identities in Task Bus comparisons', () => {
    const digest = (taskId) =>
      summarizeStudioProfile({ taskBusRecords: [{ taskId, runId: 'same-run' }] }).collections
        .taskBusRecords.identityDigest
    expect(digest('a')).not.toBe(digest('b'))
  })
})
