import { expect, it } from 'vitest'
import { easelContentReadSchema } from './easel-content-requests'
import { easelContentResultSchema } from './easel-content-results'

it('accepts only a credential-free WeChat check request', () => {
  expect(easelContentReadSchema.parse({ operation: 'accounts.wechat.check' })).toEqual({
    operation: 'accounts.wechat.check'
  })
  for (const field of ['appSecret', 'appId', 'url', 'path', 'account']) {
    expect(
      easelContentReadSchema.safeParse({ operation: 'accounts.wechat.check', [field]: 'fixture' })
        .success
    ).toBe(false)
  }
})

it('accepts the existing content envelope and rejects tokens in the connection result', () => {
  const result = {
    module: 'easel.content',
    workspace: { path: '/fixture', name: 'fixture' },
    sourceHashes: {
      'persona.py': 'a'.repeat(64),
      'templates.py': 'b'.repeat(64),
      'wechat_token.py': 'c'.repeat(64)
    },
    value: {
      kind: 'wechat_connection',
      platform: 'wechat-oa',
      configured: true,
      status: 'verified',
      message: 'API credentials verified',
      checkedAt: '2026-10-14T00:00:00Z'
    }
  }
  expect(easelContentResultSchema.safeParse(result).success).toBe(true)
  expect(
    easelContentResultSchema.safeParse({
      ...result,
      value: { ...result.value, access_token: 'fixture' }
    }).success
  ).toBe(false)
})
