import { describe, expect, it, vi } from 'vitest'
import { readHermesHistoryPage } from './hermes-history-http'

const endpoint = { port: 12345, token: 'test-only-token' }
const binding = { agent: 'hermes', sessionId: 'session-a' } as const

describe('Hermes bounded owner history', () => {
  it('reads latest history with exact profile and header authentication', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        session_id: binding.sessionId,
        messages: [{ id: 'm1', role: 'assistant', content: 'stored reply' }]
      })
    )
    const result = await readHermesHistoryPage(endpoint, binding, 900, 'seer', request)
    expect(result).toHaveLength(1)
    const [url, options] = request.mock.calls[0]
    expect(String(url)).toBe(
      'http://127.0.0.1:12345/api/sessions/session-a/messages?limit=500&order=latest&profile=seer'
    )
    expect(options?.headers).toEqual({ Authorization: 'Bearer test-only-token' })
    expect(options?.redirect).toBe('error')
  })

  it('does not fetch an empty window', async () => {
    const request = vi.fn<typeof fetch>()
    expect(await readHermesHistoryPage(endpoint, binding, 0, undefined, request)).toEqual([])
    expect(request).not.toHaveBeenCalled()
  })

  it('rejects a redirected session identity rather than showing another session', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ session_id: 'another', messages: [] }))
    await expect(readHermesHistoryPage(endpoint, binding, 10, undefined, request)).rejects.toThrow(
      'identity mismatch'
    )
  })

  it('rejects oversized bodies and invalid row shapes', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('x'.repeat(8 * 1024 * 1024 + 1)))
    await expect(readHermesHistoryPage(endpoint, binding, 10, undefined, request)).rejects.toThrow(
      'size limit'
    )
    request.mockResolvedValue(Response.json({ session_id: binding.sessionId, messages: {} }))
    await expect(readHermesHistoryPage(endpoint, binding, 10, undefined, request)).rejects.toThrow()
  })

  it('rejects HTTP failures without exposing response contents', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('private details', { status: 401 }))
    await expect(readHermesHistoryPage(endpoint, binding, 10, undefined, request)).rejects.toThrow(
      'Hermes history request failed (401)'
    )
  })

  it('does not expose malformed response contents in parse errors', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response('private-response-text'))
    await expect(readHermesHistoryPage(endpoint, binding, 10, undefined, request)).rejects.toThrow(
      'Hermes history response is not valid JSON'
    )
  })
})
