import { describe, expect, it, vi } from 'vitest'
import { N8nEngineClient } from './n8n-engine-client'
import {
  n8nBusinessApprovalAddress,
  n8nBusinessApprovalSuffix
} from './n8n-business-approval-address'

describe('original n8n signed approval transport', () => {
  it('persists feedback as literal data with its actual reviewed checkpoint', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 200 }))
    const approvalRef = `sha256:${'a'.repeat(64)}`
    const notes = '第二场更慢。\n{{ preserve literally }}'
    await new N8nEngineClient(
      'https://engine.example/base',
      'private-api-key',
      request
    ).resumeBusinessApproval(
      '1',
      'https://engine.example/base/webhook-waiting/1?signature=original',
      'approved',
      { approvalRef, notes }
    )
    expect(JSON.parse(String(request.mock.calls[0]?.[1]?.body))).toEqual({
      decision: 'approved',
      approvalRef,
      notes
    })
    expect(JSON.stringify(request.mock.calls)).not.toContain('private-api-key')
  })
  it('keeps a stage-scoped native Wait URL inside the original execution address', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 200 }))
    const link = n8nBusinessApprovalAddress(
      'https://engine.example/base/webhook-waiting/1?signature=original',
      { webhookSuffix: n8nBusinessApprovalSuffix('preview: Human approval') }
    )
    if (!link) {
      throw new Error('fixture link missing')
    }
    await new N8nEngineClient(
      'https://engine.example/base',
      'private-api-key',
      request
    ).resumeBusinessApproval('1', link, 'approved')
    expect(request.mock.calls[0]?.[0].toString()).toBe(link)
    expect(JSON.stringify(request.mock.calls)).not.toContain('private-api-key')
    expect(request.mock.calls[0]?.[1]?.redirect).toBe('error')
  })
  it('sends the original signed URL without exposing an API key or following redirects', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 200 }))
    const client = new N8nEngineClient('https://engine.example/base', 'private-api-key', request)
    await client.resumeBusinessApproval(
      '1',
      'https://engine.example/base/webhook-waiting/1?signature=original',
      'rejected'
    )
    expect(request.mock.calls[0]?.[0].toString()).toBe(
      'https://engine.example/base/webhook-waiting/1?signature=original'
    )
    expect(request.mock.calls[0]?.[1]).toEqual({
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json' },
      body: '{"decision":"rejected"}'
    })
    expect(JSON.stringify(request.mock.calls)).not.toContain('private-api-key')
  })
  it.each([
    'https://foreign.example/base/webhook-waiting/1?signature=x',
    'https://engine.example/base/webhook-waiting/2?signature=x',
    'https://engine.example/base/webhook-waiting/1',
    'https://user:secret@engine.example/base/webhook-waiting/1?signature=x',
    'https://engine.example/base/webhook-waiting/1/arbitrary?signature=x',
    `https://engine.example/base/webhook-waiting/1/studio-approval-${'a'.repeat(32)}-0/extra?signature=x`
  ])('refuses an unowned resume URL before network use', async (link) => {
    const request = vi.fn<typeof fetch>()
    await expect(
      new N8nEngineClient('https://engine.example/base', 'private', request).resumeBusinessApproval(
        '1',
        link,
        'approved'
      )
    ).rejects.toThrow('url_invalid')
    expect(request).not.toHaveBeenCalled()
  })
})
