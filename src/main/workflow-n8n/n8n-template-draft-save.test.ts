import { expect, it, vi } from 'vitest'
import { N8nEngineClient } from './n8n-engine-client'
import type { N8nWorkflowCreate } from '../../shared/workflow-n8n-engine-types'

it('saves an existing workflow draft through the original API without republishing its active version', async () => {
  const originalVersion = '11111111-1111-4111-8111-111111111111'
  const request = vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({
      id: 'original/flow',
      name: 'Original',
      active: true,
      versionId: '22222222-2222-4222-8222-222222222222',
      activeVersionId: originalVersion
    })
  )
  const client = new N8nEngineClient('https://engine.example', 'fixture-private-key', request)
  const draft: N8nWorkflowCreate = {
    name: 'Original',
    settings: { saveExecutionProgress: true },
    connections: {},
    nodes: [
      {
        name: 'Wait',
        type: 'n8n-nodes-base.wait',
        typeVersion: 1.1,
        position: [0, 0],
        parameters: { amount: 65, unit: 'seconds' }
      }
    ]
  }
  expect(await client.saveWorkflowDraft('original/flow', draft)).toMatchObject({
    activeVersionId: originalVersion
  })
  const [url, options] = request.mock.calls[0]
  expect(String(url)).toBe(
    'https://engine.example/api/v1/workflows/original%2Fflow?publishIfActive=false'
  )
  expect(options).toMatchObject({ method: 'PUT', redirect: 'error' })
  expect(JSON.parse(String(options?.body))).toEqual(draft)
})
