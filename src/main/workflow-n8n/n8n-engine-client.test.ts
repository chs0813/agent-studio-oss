import { describe, expect, it, vi } from 'vitest'
import { N8nEngineClient } from './n8n-engine-client'

const execution = {
  id: 'execution-1',
  workflowId: 'workflow',
  status: 'canceled',
  mode: 'manual',
  startedAt: '2026-10-06T00:00:00Z',
  stoppedAt: '2026-10-06T00:01:00Z'
}

describe('n8n public engine API client', () => {
  it('publishes only the frozen original workflow version and verifies its active identity', async () => {
    const versionId = '11111111-1111-4111-8111-111111111111'
    const request = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        id: 'review/flow',
        name: 'Review',
        active: true,
        activeVersionId: versionId
      })
    )
    const client = new N8nEngineClient('https://engine.example/base', 'private-key', request)
    expect(await client.publishWorkflowVersion('review/flow', versionId)).toMatchObject({
      activeVersionId: versionId
    })
    expect(String(request.mock.calls[0][0])).toBe(
      'https://engine.example/base/api/v1/workflows/review%2Fflow/publish'
    )
    expect(request.mock.calls[0][1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ versionId })
    })
    request.mockResolvedValue(
      Response.json({
        id: 'review/flow',
        name: 'Review',
        active: true,
        activeVersionId: '22222222-2222-4222-8222-222222222222'
      })
    )
    await expect(client.publishWorkflowVersion('review/flow', versionId)).rejects.toThrow(
      'n8n_workflow_published_version_mismatch'
    )
  })
  it('reads the actual nullable pin-data detail contract without inventing saved execution data', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        id: 'flow',
        name: 'Original',
        active: false,
        nodes: [],
        connections: {},
        settings: {},
        staticData: null,
        pinData: null
      })
    )
    const result = await new N8nEngineClient(
      'https://engine.example/base',
      'private-key',
      request
    ).getWorkflow('flow')
    expect(result.pinData).toBeNull()
    expect(String(request.mock.calls[0][0])).toBe(
      'https://engine.example/base/api/v1/workflows/flow'
    )
  })
  it('preserves base-path routing, pagination and the engine credential boundary', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ data: [], nextCursor: 'next' }))
    const client = new N8nEngineClient('https://engine.example/n8n/', 'private-key', request)
    await expect(
      client.listExecutions({ workflowId: 'a/b', cursor: 'cursor+next', limit: 10 })
    ).resolves.toEqual({ data: [], nextCursor: 'next' })
    const [url, options] = request.mock.calls[0]
    expect(String(url)).toBe(
      'https://engine.example/n8n/api/v1/executions?cursor=cursor%2Bnext&limit=10&workflowId=a%2Fb'
    )
    expect(options?.headers).toEqual({ 'X-N8N-API-KEY': 'private-key' })
    expect(options?.redirect).toBe('error')
  })

  it('reads authoritative execution identity after the documented identity-less stop receipt', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ status: 'canceled', mode: 'manual', finished: false }))
      .mockResolvedValueOnce(Response.json(execution))
    await expect(
      new N8nEngineClient('http://127.0.0.1:5678', 'key', request).stopExecution('execution-1')
    ).resolves.toEqual(execution)
    expect(request.mock.calls.map(([url, options]) => [String(url), options?.method])).toEqual([
      ['http://127.0.0.1:5678/api/v1/executions/execution-1/stop', 'POST'],
      ['http://127.0.0.1:5678/api/v1/executions/execution-1', 'GET']
    ])
  })

  it('preserves native n8n retry lineage and does not infer a completed execution', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        ...execution,
        id: 'retry-2',
        status: 'running',
        retryOf: 'execution-1',
        stoppedAt: undefined
      })
    )
    const actual = await new N8nEngineClient(
      'https://engine.example',
      'key',
      request
    ).retryExecution('execution-1', false)
    expect(actual).toMatchObject({
      id: 'retry-2',
      status: 'running',
      retryOf: 'execution-1',
      stoppedAt: null
    })
    expect(request.mock.calls[0][1]?.body).toBe('{"loadWorkflow":false}')
  })

  it('does not persist a local definition or invent success for rejected API imports', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response('', { status: 403 }))
    await expect(
      new N8nEngineClient('https://engine.example', 'key', request).createWorkflow({
        name: 'Imported',
        settings: {},
        connections: {},
        nodes: [
          {
            name: 'Start',
            type: 'n8n-nodes-base.manualTrigger',
            typeVersion: 1,
            position: [0, 0],
            parameters: {}
          }
        ]
      })
    ).rejects.toThrow('n8n_engine_http_403')
  })

  it('waits for original webhook registration with credential-free non-executing preflight', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(
        new Response(null, {
          status: 204,
          headers: { 'access-control-allow-methods': 'OPTIONS,POST' }
        })
      )
    await new N8nEngineClient(
      'https://engine.example',
      'private-key',
      request
    ).waitForWebhookRegistration('studio-automation-review-proof')
    expect(request).toHaveBeenCalledTimes(2)
    for (const [url, options] of request.mock.calls) {
      expect(url).toBe('https://engine.example/webhook/studio-automation-review-proof')
      expect(options?.method).toBe('OPTIONS')
      expect(options?.headers).toEqual({
        Origin: 'https://engine.example',
        'Access-Control-Request-Method': 'POST'
      })
      expect(options?.body).toBeUndefined()
    }
  })

  it('refuses non-HTTPS remote credentials and hides transport errors containing headers', async () => {
    expect(() => new N8nEngineClient('http://remote.example', 'key')).toThrow()
    expect(() => new N8nEngineClient('https://user:secret@remote.example', 'key')).toThrow()
    const request = vi.fn<typeof fetch>().mockRejectedValue(new Error('X-N8N-API-KEY: private-key'))
    await expect(
      new N8nEngineClient('https://engine.example', 'private-key', request).listWorkflows()
    ).rejects.toThrow('n8n_engine_unreachable')
  })
})
