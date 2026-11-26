import { describe, expect, it, vi } from 'vitest'
import { ensureRoomMemberSession } from './room-member-session-bootstrap'

type Member = Parameters<typeof ensureRoomMemberSession>[0]

function agent(extra: Partial<Member> = {}): Member {
  return {
    id: 'managed-agent-1',
    system: 'claude',
    workspacePath: '/work/docs',
    ...extra
  }
}

/** `provableAfter` says what makes the Room able to prove the member: nothing more, or the first turn. */
function harness(options: { provableAfter: 'create' | 'first_turn' | 'never' | 'already' }) {
  let created = false
  let sent = false
  const sendWithReceipt = vi.fn(async () => {
    sent = true
    return { turnId: 'turn-1' }
  })
  const deps = {
    createSession: vi.fn(async (): Promise<{ ok: true; sessionId: string } | { ok: false }> => {
      created = true
      return { ok: true, sessionId: 'session-1' }
    }),
    adapter: vi.fn(() => ({ sendWithReceipt })),
    ready: vi.fn(
      () =>
        options.provableAfter === 'already' ||
        (options.provableAfter === 'create' && created) ||
        (options.provableAfter === 'first_turn' && sent)
    ),
    sleep: vi.fn(async () => {})
  }
  return { deps, sendWithReceipt }
}

describe('ensureRoomMemberSession', () => {
  it('mints a session and sends the first turn for a Claude member that never had one', async () => {
    const { deps, sendWithReceipt } = harness({ provableAfter: 'first_turn' })
    await ensureRoomMemberSession(agent(), deps)
    expect(deps.createSession).toHaveBeenCalledTimes(1)
    expect(sendWithReceipt).toHaveBeenCalledTimes(1)
    expect(sendWithReceipt).toHaveBeenCalledWith(
      expect.objectContaining({
        agent: 'claude',
        sessionId: 'session-1',
        managedAgentId: 'managed-agent-1',
        cwd: '/work/docs'
      }),
      expect.stringContaining('已就緒')
    )
  })

  it('does not spend a turn when creating the session already makes the member provable', async () => {
    const { deps, sendWithReceipt } = harness({ provableAfter: 'create' })
    await ensureRoomMemberSession(agent({ system: 'codex' }), deps)
    expect(deps.createSession).toHaveBeenCalledTimes(1)
    expect(sendWithReceipt).not.toHaveBeenCalled()
  })

  it('does not spend a turn when a Claude member is already provable', async () => {
    const { deps, sendWithReceipt } = harness({ provableAfter: 'already' })
    await ensureRoomMemberSession(
      agent({ providerSession: { key: 'session_id', id: 'session-1' } }),
      deps
    )
    expect(sendWithReceipt).not.toHaveBeenCalled()
  })

  it.each(['grok', 'hermes', 'openclaw', 'workbuddy', 'antigravity', 'codex', 'opencode'] as const)(
    'gives a %s member with no session one, and a first turn only if still unprovable',
    async (system) => {
      const { deps, sendWithReceipt } = harness({ provableAfter: 'first_turn' })
      await ensureRoomMemberSession(agent({ system }), deps)
      expect(deps.createSession).toHaveBeenCalledTimes(1)
      expect(sendWithReceipt).toHaveBeenCalledTimes(1)
    }
  )

  it('activates the unproven Grok primary minted by hiring without a private-chat round', async () => {
    const { deps, sendWithReceipt } = harness({ provableAfter: 'first_turn' })
    await ensureRoomMemberSession(
      agent({ system: 'grok', providerSession: { key: 'session_id', id: 'session-1' } }),
      deps
    )
    expect(deps.createSession).toHaveBeenCalledOnce()
    expect(sendWithReceipt).toHaveBeenCalledOnce()
    expect(deps.ready()).toBe(true)
  })

  it('never replaces an existing session of another provider', async () => {
    const { deps, sendWithReceipt } = harness({ provableAfter: 'never' })
    deps.createSession.mockResolvedValueOnce({ ok: true, sessionId: 'old' })
    await ensureRoomMemberSession(
      agent({ system: 'grok', providerSession: { key: 'session_id', id: 'old' } }),
      deps
    )
    expect(deps.createSession).toHaveBeenCalledOnce()
    expect(sendWithReceipt).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'old' }),
      expect.any(String)
    )
  })

  it('passes the OpenClaw gateway identity with the first turn', async () => {
    const { deps, sendWithReceipt } = harness({ provableAfter: 'first_turn' })
    await ensureRoomMemberSession(agent({ system: 'openclaw', openClawAgentId: 'claw-7' }), deps)
    expect(sendWithReceipt).toHaveBeenCalledWith(
      expect.objectContaining({ agentInstanceId: 'claw-7' }),
      expect.any(String)
    )
  })

  it('reports an actual primary-session creation failure', async () => {
    const { deps, sendWithReceipt } = harness({ provableAfter: 'first_turn' })
    deps.createSession.mockResolvedValueOnce({ ok: false })
    await expect(ensureRoomMemberSession(agent(), deps)).rejects.toThrow(
      'room_native_owner_unavailable'
    )
    expect(sendWithReceipt).not.toHaveBeenCalled()
  })

  it('gives up waiting after the open window when the turn never makes it provable', async () => {
    const { deps } = harness({ provableAfter: 'never' })
    await ensureRoomMemberSession(agent(), deps)
    expect(deps.sleep).toHaveBeenCalledTimes(60)
  })

  it('does not throw when the first turn is refused', async () => {
    const { deps, sendWithReceipt } = harness({ provableAfter: 'never' })
    sendWithReceipt.mockRejectedValueOnce(new Error('quota'))
    await expect(ensureRoomMemberSession(agent(), deps)).resolves.toBeUndefined()
  })
})
