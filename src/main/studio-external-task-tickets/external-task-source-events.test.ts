import { expect, it, vi } from 'vitest'
import { deliverExternalTaskSourceEvent } from './external-task-source-events'
import type { StudioExternalTaskSnapshot } from '../../shared/studio-external-task-ticket'
it('delivers original source facts to the existing automation owner with stable revision dedupe', async () => {
  const deliverEvent = vi.fn(async () => [])
  const snapshot: StudioExternalTaskSnapshot = {
    source: {
      kind: 'external_issue',
      context: {
        kind: 'task-source',
        provider: 'jira',
        projectId: 'account-backed-task-source',
        hostId: 'local',
        providerIdentity: { provider: 'jira', siteId: 'site' }
      },
      item: { kind: 'issue', id: 'TEST-1' },
      providerItemId: 'immutable-1',
      url: 'https://jira.example/TEST-1'
    },
    title: 'Title',
    body: '',
    state: 'Open',
    revision: '2026-11-01T00:00:00Z',
    labels: ['ready'],
    comments: []
  }
  await deliverExternalTaskSourceEvent({ deliverEvent }, snapshot)
  await deliverExternalTaskSourceEvent({ deliverEvent }, snapshot)
  expect(deliverEvent.mock.calls[0]).toEqual(deliverEvent.mock.calls[1])
  expect(deliverEvent).toHaveBeenCalledWith(
    expect.objectContaining({
      type: 'external_issue',
      event: 'updated',
      labels: ['ready'],
      occurredAt: 1793491200000
    })
  )
})
