import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { expect, it, vi } from 'vitest'
import { createBusinessFixture } from './studio-organization-business-fixture'
import { initializeBusinessSessions } from './studio-organization-business-sessions'

it('uses the selected existing system identity without changing the stable roster', () => {
  const directory = mkdtempSync(join(tmpdir(), 'organization-roster-'))
  const rosterPath = join(directory, 'roster.json')
  const roster = JSON.stringify({
    managedAgentInstances: [
      { id: 'installed-project-owner-ui-seed', system: 'codex' },
      { id: 'installed-grok-ui-seed', system: 'grok' },
      {
        id: 'existing-workbuddy',
        system: 'workbuddy',
        displayName: 'Original WorkBuddy identity',
        createdAt: '2026-10-10T00:00:00Z',
        workspacePath: '/original-workspace',
        providerSession: { key: 'session_id', id: 'original-native-session' }
      }
    ]
  })
  writeFileSync(rosterPath, roster)
  vi.stubEnv('STUDIO_ORGANIZATION_TEST_ROSTER', rosterPath)
  try {
    const fixture = createBusinessFixture(directory, [], 'existing-workbuddy')
    expect(fixture.ids).toHaveLength(3)
    expect(fixture.agents[1]).toMatchObject({
      id: 'existing-workbuddy',
      system: 'workbuddy',
      displayName: 'Original WorkBuddy identity',
      createdAt: '2026-10-10T00:00:00Z',
      workspacePath: fixture.workspace,
      providerSession: { key: 'session_id', id: 'original-native-session' }
    })
    expect(readFileSync(rosterPath, 'utf8')).toBe(roster)
    expect(
      readFileSync(join(fixture.profile, 'profiles/local-default/orca-data.json'), 'utf8')
    ).not.toContain('original-native-session')
    expect(() => createBusinessFixture(directory, [], 'missing-agent')).toThrow(
      'Stable test identity missing'
    )
  } finally {
    vi.unstubAllEnvs()
    rmSync(directory, { recursive: true, force: true })
  }
})

it('sends readiness with the same original workspace binding for WorkBuddy', async () => {
  const evaluate = vi.fn<Page['evaluate']>()
  evaluate.mockResolvedValueOnce({ ok: true, queueItemId: 'queue' })
  evaluate.mockResolvedValueOnce({ items: [{ id: 'queue', status: 'completed' }] })
  await initializeBusinessSessions({ evaluate }, [
    {
      id: 'existing-workbuddy',
      system: 'workbuddy',
      displayName: 'Original WorkBuddy identity',
      workspaceId: 'workspace',
      workspacePath: '/owned-business-workspace',
      createdAt: '2026-10-10T00:00:00Z',
      lastOpenedAt: null,
      tabId: null,
      providerSession: { key: 'session_id', id: 'original-session' }
    }
  ])
  for (const call of evaluate.mock.calls) {
    expect(call[1]).toMatchObject({
      agent: 'workbuddy',
      sessionId: 'original-session',
      options: { managedAgentId: 'existing-workbuddy', cwd: '/owned-business-workspace' }
    })
  }
})
