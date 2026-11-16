import { describe, expect, it } from 'vitest'
import {
  isAgentStudioDeepLinkProtocol,
  PRODUCT_IDENTITY,
  startsWithAgentStudioDeepLink
} from './product-identity'

describe('Agent Studio product identity', () => {
  it('owns a distinct application and primary deep-link identity', () => {
    expect(PRODUCT_IDENTITY).toMatchObject({
      appId: 'com.agentstudio.desktop',
      productName: 'Agent Studio',
      protocolScheme: 'agent-studio'
    })
  })

  it('reads legacy deep links only as a migration compatibility input', () => {
    expect(isAgentStudioDeepLinkProtocol('agent-studio:')).toBe(true)
    expect(isAgentStudioDeepLinkProtocol('orca:')).toBe(true)
    expect(startsWithAgentStudioDeepLink('agent-studio://pair')).toBe(true)
    expect(startsWithAgentStudioDeepLink('orca://pair')).toBe(true)
    expect(isAgentStudioDeepLinkProtocol('https:')).toBe(false)
  })
})
