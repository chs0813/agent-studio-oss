import { describe, expect, it } from 'vitest'
import {
  n8nBusinessApprovalAddress,
  n8nBusinessApprovalSuffix,
  n8nBusinessApprovalPath
} from './n8n-business-approval-address'

describe('original n8n approval address scopes', () => {
  it('keeps the original signature while separating stages', () => {
    const link = 'https://engine.example/base/webhook-waiting/1?signature=original'
    const options = { webhookSuffix: n8nBusinessApprovalSuffix('design: Human approval') }
    const first = n8nBusinessApprovalAddress(link, options)
    const preview = n8nBusinessApprovalAddress(link, {
      webhookSuffix: n8nBusinessApprovalSuffix('preview: Human approval')
    })
    if (!first || !preview) {
      throw new Error('fixture address missing')
    }
    expect(new Set([first, preview]).size).toBe(2)
    expect(new URL(first).searchParams.get('signature')).toBe('original')
    expect(n8nBusinessApprovalPath(new URL(first).pathname, '/base/webhook-waiting/1')).toBe(true)
    expect(n8nBusinessApprovalPath(new URL(first).pathname, '/base/webhook-waiting/2')).toBe(false)
    expect(n8nBusinessApprovalAddress(link, {})).toBe(link)
    expect(n8nBusinessApprovalAddress(link, { webhookSuffix: '={{ process.exit() }}' })).toBeNull()
    expect(
      n8nBusinessApprovalPath('/base/webhook-waiting/1/arbitrary', '/base/webhook-waiting/1')
    ).toBe(false)
  })
})
