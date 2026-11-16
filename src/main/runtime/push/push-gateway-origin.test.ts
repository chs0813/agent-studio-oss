import { describe, expect, it } from 'vitest'
import { resolvePushGatewayOrigin } from './push-gateway-origin'

describe('resolvePushGatewayOrigin', () => {
  it('does not contact the inherited upstream gateway by default', () => {
    expect(resolvePushGatewayOrigin({}, true)).toBeNull()
  })

  it('accepts an independently configured HTTPS gateway', () => {
    expect(
      resolvePushGatewayOrigin({ AGENT_STUDIO_PUSH_GATEWAY_URL: 'https://push.example.com' }, true)
    ).toBe('https://push.example.com')
  })

  it('retains the legacy environment key only as configuration migration input', () => {
    expect(
      resolvePushGatewayOrigin({ ORCA_PUSH_GATEWAY_URL: 'http://localhost:4101' }, false)
    ).toBe('http://localhost:4101')
  })
})
