import { afterEach, describe, expect, it, vi } from 'vitest'
import { nativeCliEnvironment, prepareClaudeNativeTurn } from './native-cli-session-launch'

vi.mock('../rate-limits/claude-oauth-credentials', () => ({
  readClaudeOAuthCredentials: vi.fn(async () => ({
    token: null,
    source: 'none',
    hasRefreshableCredentials: false
  }))
}))

describe('Studio Claude native launch', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('captures the credential used for launch rather than a later environment change', async () => {
    const input = {
      binding: { agent: 'claude' as const, sessionId: 's' },
      text: 'hello',
      initialTurn: true,
      hasLaunchOverride: false
    }
    vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', 'test-account-a')
    const first = await prepareClaudeNativeTurn(input)
    const same = await prepareClaudeNativeTurn({
      ...input,
      binding: { ...input.binding, sessionId: 'other' }
    })
    vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', 'test-account-b')
    const second = await prepareClaudeNativeTurn(input)
    expect(first?.quotaIdentity).toEqual(same?.quotaIdentity)
    expect(first?.quotaIdentity).toBeDefined()
    expect(first?.quotaIdentity).not.toEqual(second?.quotaIdentity)
    expect(JSON.stringify(first?.quotaIdentity)).not.toContain('test-account-a')
    vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', '')
    expect((await prepareClaudeNativeTurn(input))?.quotaIdentity).toBeUndefined()
  })

  it.each(['grok', 'openclaw'] as const)('does not prepare a Claude turn for %s', (agent) => {
    expect(
      prepareClaudeNativeTurn({
        binding: { agent, sessionId: 'session-1' },
        text: 'hello',
        initialTurn: true,
        hasLaunchOverride: false
      })
    ).toBeNull()
  })

  it('keeps an explicit test launch override untouched', () => {
    expect(
      prepareClaudeNativeTurn({
        binding: { agent: 'claude', sessionId: 'session-1' },
        text: 'hello',
        initialTurn: true,
        hasLaunchOverride: true
      })
    ).toBeNull()
  })

  it("keeps the user's Claude sign-in and drops only inherited third-party routing", () => {
    vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', 'subscription-token')
    vi.stubEnv('ANTHROPIC_BASE_URL', 'http://127.0.0.1:9999')
    vi.stubEnv('ANTHROPIC_API_KEY', 'gateway-key')
    vi.stubEnv('ANTHROPIC_MODEL', 'agent-gateway-auto')
    const env = nativeCliEnvironment('claude')
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe('subscription-token')
    expect(env.ANTHROPIC_BASE_URL).toBeUndefined()
    expect(env.ANTHROPIC_API_KEY).toBeUndefined()
    expect(env.ANTHROPIC_MODEL).toBeUndefined()
  })

  it.each([
    { initialTurn: true, streamJsonInput: false },
    { initialTurn: false, streamJsonInput: true }
  ])('launches with the native settings sources and no Studio route %j', async (shape) => {
    const prepared = await prepareClaudeNativeTurn({
      binding: { agent: 'claude', sessionId: 'session-1', cwd: '/tmp/ws' },
      text: 'hello',
      hasLaunchOverride: false,
      ...shape
    })
    if (!prepared) {
      throw new Error('Claude turn was not prepared')
    }
    expect(prepared.env.ORCA_AGENT_SESSION_ID).toBe('session-1')
    expect(prepared.args[prepared.args.indexOf('--setting-sources') + 1]).toBe('user,project,local')
    expect(prepared.args).toContain(shape.initialTurn ? '--session-id' : '--resume')
    expect(prepared.args[prepared.args.indexOf('--input-format') + 1]).toBe(
      shape.streamJsonInput ? 'stream-json' : 'text'
    )
    expect(prepared.args).not.toContain('--settings')
    expect(prepared.args).not.toContain('--model')
  })

  it('passes a model chosen for the session and ignores the retired Gateway alias', async () => {
    const args = async (model: string) =>
      (
        await prepareClaudeNativeTurn({
          binding: { agent: 'claude', sessionId: 'session-1', model },
          text: 'hi',
          initialTurn: false,
          hasLaunchOverride: false
        })
      )?.args ?? []
    const chosen = await args('sonnet')
    expect(chosen[chosen.indexOf('--model') + 1]).toBe('sonnet')
    expect(await args('agent-gateway-auto')).not.toContain('--model')
  })
})

it('names Claude children for the chat and drops inherited terminal identity', () => {
  vi.stubEnv('ORCA_PANE_KEY', 'foreign-pane')
  vi.stubEnv('ORCA_AGENT_SESSION_ID', 'foreign-chat')
  try {
    const env = nativeCliEnvironment('claude', {
      agent: 'claude',
      sessionId: 'chat-session',
      workspaceId: 'folder:chat-workspace'
    })
    expect(env.ORCA_AGENT_SESSION_ID).toBe('chat-session')
    expect(env.ORCA_AGENT_WORKSPACE_ID).toBe('folder:chat-workspace')
    expect(env.ORCA_PANE_KEY).toBeUndefined()
  } finally {
    vi.unstubAllEnvs()
  }
})
