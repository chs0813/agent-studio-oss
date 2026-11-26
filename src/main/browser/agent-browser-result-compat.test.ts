import { describe, expect, it } from 'vitest'
import { isAgentBrowserStaleRefError, withoutDaemonLifecycle } from './agent-browser-result-compat'
import { translateResult } from './agent-browser-bridge-result'

describe('agent-browser result compatibility', () => {
  it('treats the 0.39 stale-ref wording like an unknown ref', () => {
    expect(
      isAgentBrowserStaleRefError(
        'Stale ref for role=button name=Approve cannot be recovered: several elements now match.'
      )
    ).toBe(true)
    expect(isAgentBrowserStaleRefError('Unknown ref: @e9')).toBe(true)
    expect(isAgentBrowserStaleRefError('navigation failed')).toBe(false)
  })

  it('classifies a stale ref reply as browser_stale_ref', () => {
    const out = translateResult(
      JSON.stringify({ success: false, error: 'Stale ref for role=link cannot be recovered' })
    )
    expect(out).toEqual({
      ok: false,
      error: { code: 'browser_stale_ref', message: 'Stale ref for role=link cannot be recovered' }
    })
  })

  it('drops the daemon lifecycle bookkeeping from result data only', () => {
    expect(withoutDaemonLifecycle({ title: 'T', lifecycle: { launchHash: 'x' } })).toEqual({
      title: 'T'
    })
    expect(withoutDaemonLifecycle('text')).toBe('text')
    expect(withoutDaemonLifecycle([{ lifecycle: 1 }])).toEqual([{ lifecycle: 1 }])
    expect(withoutDaemonLifecycle(null)).toBeNull()
    const out = translateResult(
      JSON.stringify({ success: true, data: { url: 'https://a.test', lifecycle: { s: 1 } } })
    )
    expect(out).toEqual({ ok: true, result: { url: 'https://a.test' } })
  })
})
