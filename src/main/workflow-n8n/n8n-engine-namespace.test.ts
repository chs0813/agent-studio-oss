import { describe, expect, it, vi } from 'vitest'
import { N8nEngineClient } from './n8n-engine-client'
import { ensureN8nEngineNamespace } from './n8n-engine-namespace'

describe('original n8n persistent engine namespace', () => {
  it('finds a marker on another original page and rejects an exhausted scan without creating one', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ data: [], nextCursor: 'next' }))
      .mockResolvedValueOnce(
        Response.json({ data: [{ id: 'later', name: 'Agent Studio engine' }], nextCursor: null })
      )
    const client = new N8nEngineClient('https://engine.example', 'private', request)
    expect(await ensureN8nEngineNamespace(client)).toBe('n8n-tag:later')
    expect(String(request.mock.calls[1][0])).toContain('cursor=next')
    let page = 0
    request
      .mockReset()
      .mockImplementation(async () => Response.json({ data: [], nextCursor: String(++page) }))
    await expect(ensureN8nEngineNamespace(client)).rejects.toThrow(
      'n8n_engine_namespace_pagination_limit'
    )
    expect(request).toHaveBeenCalledTimes(20)
  })

  it('rejects a mismatched created marker and a conflict without an actual persisted winner', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ data: [], nextCursor: null }))
      .mockResolvedValueOnce(Response.json({ id: 'wrong', name: 'unrelated-tag' }))
    const client = new N8nEngineClient('https://engine.example', 'private', request)
    await expect(ensureN8nEngineNamespace(client)).rejects.toThrow(
      'n8n_engine_namespace_marker_invalid'
    )
    request
      .mockReset()
      .mockResolvedValueOnce(Response.json({ data: [], nextCursor: null }))
      .mockResolvedValueOnce(new Response('', { status: 409 }))
      .mockResolvedValueOnce(Response.json({ data: [], nextCursor: null }))
    await expect(ensureN8nEngineNamespace(client)).rejects.toThrow(
      'n8n_engine_namespace_marker_missing'
    )
  })

  it('reads the original persisted marker without creating another one', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        data: [{ id: 'stable-original-id', name: 'Agent Studio engine' }],
        nextCursor: null
      })
    )
    const client = new N8nEngineClient('https://engine.example/base', 'private', request)
    expect(await ensureN8nEngineNamespace(client)).toBe('n8n-tag:stable-original-id')
    expect(request).toHaveBeenCalledTimes(1)
    expect(String(request.mock.calls[0][0])).toBe(
      'https://engine.example/base/api/v1/tags?limit=250'
    )
  })

  it('creates one original tag only when no persisted marker exists', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ data: [], nextCursor: null }))
      .mockResolvedValueOnce(Response.json({ id: 'new-id', name: 'Agent Studio engine' }))
    expect(
      await ensureN8nEngineNamespace(
        new N8nEngineClient('https://engine.example', 'private', request)
      )
    ).toBe('n8n-tag:new-id')
    expect(request.mock.calls[1][1]?.body).toBe(JSON.stringify({ name: 'Agent Studio engine' }))
  })

  it('uses the winner of an original unique-name creation race', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ data: [], nextCursor: null }))
      .mockResolvedValueOnce(new Response('', { status: 409 }))
      .mockResolvedValueOnce(
        Response.json({
          data: [{ id: 'winner', name: 'Agent Studio engine' }],
          nextCursor: null
        })
      )
    expect(
      await ensureN8nEngineNamespace(
        new N8nEngineClient('https://engine.example', 'private', request)
      )
    ).toBe('n8n-tag:winner')
  })

  it('does not swallow denied scopes or install a fabricated local fallback', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response('', { status: 403 }))
    await expect(
      ensureN8nEngineNamespace(new N8nEngineClient('https://engine.example', 'private', request))
    ).rejects.toThrow('n8n_engine_http_403')
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('bounds pagination and refuses malformed or duplicate markers', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => Response.json({ data: [], nextCursor: 'same' }))
    await expect(
      ensureN8nEngineNamespace(new N8nEngineClient('https://engine.example', 'private', request))
    ).rejects.toThrow('n8n_engine_namespace_pagination_invalid')
    expect(request).toHaveBeenCalledTimes(2)
    request.mockReset().mockResolvedValue(
      Response.json({
        data: [
          { id: 'one', name: 'Agent Studio engine' },
          { id: 'two', name: 'Agent Studio engine' }
        ],
        nextCursor: null
      })
    )
    await expect(
      ensureN8nEngineNamespace(new N8nEngineClient('https://engine.example', 'private', request))
    ).rejects.toThrow('n8n_engine_namespace_ambiguous')
  })
})
