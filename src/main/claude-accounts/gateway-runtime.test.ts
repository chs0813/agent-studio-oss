import { describe, expect, it } from 'vitest'
import { fetchClaudeRateLimits } from '../rate-limits/claude-fetcher'
import { getClaudeGatewayRuntimePreparation } from './gateway-runtime'

const profile = [
  'ANTHROPIC_BASE_URL=http://127.0.0.1:18788',
  'export ANTHROPIC_AUTH_TOKEN="gateway-token"',
  'ANTHROPIC_MODEL=agent-gateway-auto',
  'ANTHROPIC_DEFAULT_SONNET_MODEL=agent-gateway-auto',
  'UNRELATED_SECRET=must-not-be-read'
].join('\n')

describe('getClaudeGatewayRuntimePreparation', () => {
  it('uses only the allowlisted local Gateway profile without changing Claude config roots', () => {
    const preparation = getClaudeGatewayRuntimePreparation({
      homeDir: '/Users/tester',
      profilePath: '/Users/tester/.config/claude-cli/gateway.env',
      readFile: () => profile
    })

    expect(preparation).toMatchObject({
      configDir: '/Users/tester/.claude',
      provenance: 'agent-gateway:claude-code',
      stripAuthEnv: false,
      supportsUsageFetch: false,
      envPatch: {
        ANTHROPIC_BASE_URL: 'http://127.0.0.1:18788',
        ANTHROPIC_AUTH_TOKEN: 'gateway-token',
        ANTHROPIC_MODEL: 'agent-gateway-auto',
        CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: '1'
      }
    })
    expect(preparation.envPatch.CLAUDE_CONFIG_DIR).toBeUndefined()
    expect('UNRELATED_SECRET' in preparation.envPatch).toBe(false)
  })

  it('rejects profiles that do not provide an explicit local gateway token', () => {
    expect(() =>
      getClaudeGatewayRuntimePreparation({
        profilePath: '/profile.env',
        readFile: () => 'ANTHROPIC_BASE_URL=http://127.0.0.1:18788\n'
      })
    ).toThrow('missing ANTHROPIC_AUTH_TOKEN')
  })

  it('rejects a non-local base URL instead of turning the profile into a remote credential sink', () => {
    expect(() =>
      getClaudeGatewayRuntimePreparation({
        profilePath: '/profile.env',
        readFile: () =>
          'ANTHROPIC_BASE_URL=https://example.com\nANTHROPIC_AUTH_TOKEN=gateway-token\n'
      })
    ).toThrow('must use a local gateway')
  })

  it('reports subscription usage as unavailable instead of probing provider OAuth', async () => {
    const limits = await fetchClaudeRateLimits({
      authPreparation: getClaudeGatewayRuntimePreparation({
        profilePath: '/profile.env',
        readFile: () => profile
      })
    })

    expect(limits).toMatchObject({
      provider: 'claude',
      status: 'unavailable',
      error: 'Claude subscription usage is unavailable through the Agent Gateway route',
      usageMetadata: {
        attemptedSources: [],
        authProvenance: 'agent-gateway:claude-code'
      }
    })
  })
})
