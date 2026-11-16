import { expect, it } from 'vitest'
import { externalSource } from './external-task-ticket.fixture'
import { externalTaskSourceBlocker } from './external-task-ticket-context'
it('rejects incomplete source authority without reconstructing it from a URL or assuming the local host', () => {
  expect(externalTaskSourceBlocker(null)).toBeTruthy()
  expect(externalTaskSourceBlocker({ ...externalSource, hostId: '' })).toBeTruthy()
  expect(externalTaskSourceBlocker({ ...externalSource, providerIdentity: null })).toBeTruthy()
  expect(externalTaskSourceBlocker({ ...externalSource, repoId: null })).toBeTruthy()
  expect(externalTaskSourceBlocker(externalSource)).toBeNull()
  expect(
    externalTaskSourceBlocker({
      ...externalSource,
      provider: 'linear',
      hostId: 'local',
      repoId: null,
      providerIdentity: { provider: 'linear', workspaceId: 'workspace' }
    })
  ).toBeNull()
  expect(
    externalTaskSourceBlocker({
      ...externalSource,
      provider: 'jira',
      hostId: 'local',
      repoId: null,
      providerIdentity: { provider: 'jira', siteId: 'site' }
    })
  ).toBeNull()
})

it('requires real GitLab authority and the paired runtime for nonlocal Jira/Linear', () => {
  expect(
    externalTaskSourceBlocker({
      ...externalSource,
      provider: 'gitlab',
      providerIdentity: { provider: 'gitlab', projectId: '123' }
    })
  ).toBeTruthy()
  expect(
    externalTaskSourceBlocker({
      ...externalSource,
      provider: 'gitlab',
      providerIdentity: {
        provider: 'gitlab',
        projectId: '123',
        namespace: 'group',
        project: 'repo',
        webUrl: 'https://gitlab.example/group/repo'
      }
    })
  ).toBeNull()
  expect(
    externalTaskSourceBlocker({
      ...externalSource,
      provider: 'jira',
      repoId: null,
      providerIdentity: { provider: 'jira', siteId: 'site' }
    })
  ).toBe('source_runtime_required')
})
