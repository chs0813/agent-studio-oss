import { expect, it, vi } from 'vitest'
import { readN8nPublicationStatus } from './n8n-publication-status'
import { isN8nVersionApplied } from '../../shared/n8n-publication-status'

const version = '11111111-1111-4111-8111-111111111111'
const applied = { status: 'published', liveVersionId: version, pendingVersionId: null } as const

it('reads the configured service status with the original editor session, without a public key', async () => {
  const request = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () =>
    Response.json({ data: applied })
  )
  expect(
    await readN8nPublicationStatus('https://engine.example/prefix/', 'workflow/id', request)
  ).toEqual(applied)
  expect(request).toHaveBeenCalledExactlyOnceWith(
    'https://engine.example/prefix/rest/workflows/workflow%2Fid/publication-status',
    expect.objectContaining({ method: 'GET', credentials: 'include', redirect: 'error' })
  )
  expect(request.mock.calls[0]?.length).toBe(2)
})

it.each([401, 403, 404, 500])('does not claim readiness after HTTP %s', async (code) => {
  const request = vi.fn(async () => new Response(null, { status: code }))
  const result = await readN8nPublicationStatus('https://engine.example', 'flow', request)
  expect(result).toEqual({
    status: 'unverifiable',
    reason: code === 401 || code === 403 ? 'login_required' : 'unavailable'
  })
  expect(request).toHaveBeenCalledTimes(1)
})

it('does not retry network errors or accept malformed status as a live version', async () => {
  for (const request of [
    vi.fn(async () => {
      throw new Error('offline')
    }),
    vi.fn(async () => Response.json({ data: { ...applied, liveVersionId: 'not-a-version' } }))
  ]) {
    expect(await readN8nPublicationStatus('https://engine.example', 'flow', request)).toEqual({
      status: 'unverifiable',
      reason: 'unavailable'
    })
    expect(request).toHaveBeenCalledTimes(1)
  }
})

it('requires a settled original live UUID, not the desired version or a fixed delay', () => {
  expect(isN8nVersionApplied(applied, version)).toBe(true)
  expect(isN8nVersionApplied(applied, '22222222-2222-4222-8222-222222222222')).toBe(false)
  expect(isN8nVersionApplied({ ...applied, pendingVersionId: version }, version)).toBe(false)
  expect(isN8nVersionApplied({ ...applied, status: 'in_progress' }, version)).toBe(false)
  expect(isN8nVersionApplied({ status: 'unverifiable', reason: 'login_required' }, version)).toBe(
    false
  )
})

it.each([
  'not-a-url',
  'file:///tmp/flow',
  'https://user:pass@engine.example',
  'https://engine.example/?key=private',
  'https://engine.example/#fragment'
])('does not read an invalid configured service %s', async (baseUrl) => {
  const request = vi.fn()
  expect(await readN8nPublicationStatus(baseUrl, 'flow', request)).toEqual({
    status: 'unverifiable',
    reason: 'unavailable'
  })
  expect(request).not.toHaveBeenCalled()
})

it.each([null, {}, { data: { status: 'published' } }])(
  'does not accept incomplete original response %j',
  async (data) => {
    expect(
      await readN8nPublicationStatus('https://engine.example', 'flow', async () =>
        Response.json(data)
      )
    ).toEqual({ status: 'unverifiable', reason: 'unavailable' })
  }
)
