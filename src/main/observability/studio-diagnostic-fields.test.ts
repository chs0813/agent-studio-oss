import { describe, expect, it } from 'vitest'
import { studioDiagnosticErrorCode, studioDiagnosticRef } from './studio-diagnostic-fields'

describe('Studio diagnostic fields', () => {
  it('correlates exact IDs without logging them', () => {
    const ref = studioDiagnosticRef('private-session-id')
    expect(ref).toMatch(/^[a-f0-9]{12}$/)
    expect(ref).toBe(studioDiagnosticRef('private-session-id'))
    expect(ref).not.toContain('private-session-id')
  })

  it('keeps controlled error codes but drops provider text and paths', () => {
    expect(studioDiagnosticErrorCode(new Error('room_native_reply_timeout'), 'fallback')).toBe(
      'room_native_reply_timeout'
    )
    expect(studioDiagnosticErrorCode('model failed at /private/project', 'fallback')).toBe(
      'fallback'
    )
    expect(studioDiagnosticErrorCode('sk-secret', 'fallback')).toBe('fallback')
  })
})
