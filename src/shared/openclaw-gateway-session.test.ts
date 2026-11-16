import { describe, expect, it } from 'vitest'
import {
  isDurableOpenClawGatewaySessionKey,
  isStudioManagedOpenClawGatewaySessionKey,
  mintOpenClawGatewaySessionKey,
  resolveOpenClawCreateGatewayKey
} from './openclaw-gateway-session'

describe('OpenClaw Gateway session identity', () => {
  it('accepts agent-scoped Gateway keys and rejects disposable ACP bridge ids', () => {
    expect(isDurableOpenClawGatewaySessionKey('agent:main:created-1')).toBe(true)
    expect(isDurableOpenClawGatewaySessionKey('agent:jace:studio-managed-agent-1')).toBe(true)
    expect(isDurableOpenClawGatewaySessionKey('acp:3f2a')).toBe(false)
    expect(isDurableOpenClawGatewaySessionKey('acp-bridge:3f2a')).toBe(false)
    expect(isDurableOpenClawGatewaySessionKey('pending-create')).toBe(false)
  })

  it('mints a stable Gateway key from the Studio managed Agent identity', () => {
    expect(
      mintOpenClawGatewaySessionKey({
        managedAgentId: 'managed-agent-1',
        agentInstanceId: 'jace'
      })
    ).toBe('agent:jace:studio-managed-agent-1')
    expect(mintOpenClawGatewaySessionKey({ managedAgentId: 'managed-agent-1' })).toBe(
      'agent:main:studio-managed-agent-1'
    )
  })

  it('reuses an already durable key instead of minting a second identity', () => {
    expect(
      resolveOpenClawCreateGatewayKey({
        agent: 'openclaw',
        sessionId: 'agent:main:existing',
        managedAgentId: 'managed-agent-1'
      })
    ).toBe('agent:main:existing')
    expect(
      resolveOpenClawCreateGatewayKey({
        agent: 'openclaw',
        sessionId: 'pending-create',
        managedAgentId: 'managed-agent-1'
      })
    ).toBe('agent:main:studio-managed-agent-1')
  })

  it('mints an independent Room key and recognizes its unmaterialized Studio reservation', () => {
    const room = mintOpenClawGatewaySessionKey({
      managedAgentId: 'managed-agent-1',
      agentInstanceId: 'jace',
      conversationId: 'room-claim-123'
    })
    expect(room).toBe('agent:jace:studio-room-room-claim-123')
    expect(isStudioManagedOpenClawGatewaySessionKey(room)).toBe(true)
    expect(isStudioManagedOpenClawGatewaySessionKey('agent:jace:user-created')).toBe(false)
    expect(room).not.toBe(
      mintOpenClawGatewaySessionKey({ managedAgentId: 'managed-agent-1', agentInstanceId: 'jace' })
    )
  })
})
