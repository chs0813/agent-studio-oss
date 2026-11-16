import { expect, it, vi } from 'vitest'
import { readExternalAgentReadiness } from './external-agent-readiness'

it('reports missing setup without opening the external execution runtime', () => {
  const readCredentials = vi.fn(() => null)
  expect(readExternalAgentReadiness(readCredentials)).toEqual({
    providerId: 'grokbot',
    status: 'needsConfiguration',
    enabled: false,
    credentialsConfigured: false,
    blockers: ['webhook_credentials_missing', 'callback_node_unconfigured', 'acl_unverified']
  })
  expect(readCredentials).toHaveBeenCalledOnce()
})

it('exposes presence only, never credentials or an enabled claim', () => {
  const value = readExternalAgentReadiness(() => ({
    url: 'https://fixture.invalid/private',
    key: 'fixture-secret'
  }))
  expect(value).toEqual({
    providerId: 'grokbot',
    status: 'needsConfiguration',
    enabled: false,
    credentialsConfigured: true,
    blockers: ['callback_node_unconfigured', 'acl_unverified']
  })
  expect(JSON.stringify(value)).not.toContain('fixture-secret')
  expect(JSON.stringify(value)).not.toContain('fixture.invalid')
})
