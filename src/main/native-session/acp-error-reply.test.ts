import { describe, expect, it } from 'vitest'
import { acpErrorReplyFailure } from './acp-error-reply'

describe('acpErrorReplyFailure', () => {
  it('turns a rejected-credential reply into a failure that says how to recover', () => {
    const failure = acpErrorReplyFailure(
      '⚠ UNAUTHENTICATED (code 401): Request had invalid authentication credentials.',
      'Antigravity'
    )
    expect(failure?.message).toMatch(/^⚠ UNAUTHENTICATED \(code 401\)/)
    expect(failure?.message).toContain('Antigravity 的服务端拒绝了这一轮使用的登录凭证')
  })

  it('keeps other backend errors as they are', () => {
    const failure = acpErrorReplyFailure('⚠ RESOURCE_EXHAUSTED (code 429): Quota exceeded.', 'X')
    expect(failure?.message).toBe('⚠ RESOURCE_EXHAUSTED (code 429): Quota exceeded.')
  })

  it('leaves ordinary answers alone, including ones that quote an error later on', () => {
    expect(acpErrorReplyFailure('Done. 12 files copied.', 'X')).toBeNull()
    expect(acpErrorReplyFailure('The API said ⚠ UNAUTHENTICATED (code 401): …', 'X')).toBeNull()
    expect(acpErrorReplyFailure('', 'X')).toBeNull()
  })
})
