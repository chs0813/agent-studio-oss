import { describe, expect, it, vi } from 'vitest'
import { MANAGED_AGENT_ROLE_TEMPLATES } from '../../shared/managed-agent-role-template-catalog'
import {
  emptyDirectoryGovernance,
  type ManagedAgentDirectorySnapshot
} from '../../shared/managed-agent-directory-types'
import { hermesRoomProtocolFixture } from './hermes-room-protocol.fixture'
import {
  managedAgentRolePrompt,
  legacyManagedAgentRolePrompt,
  resolveManagedAgentRoleContext,
  recordManagedAgentRoleContext
} from './managed-agent-role-context'

const binding = {
  agent: 'hermes',
  managedAgentId: 'hermes-member',
  sessionId: 'hermes-private',
  agentInstanceId: 'research',
  cwd: '/isolated-org5'
} as const

function fixture() {
  const template = MANAGED_AGENT_ROLE_TEMPLATES[1]
  const snapshot: ManagedAgentDirectorySnapshot = {
    ...emptyDirectoryGovernance(),
    projects: [],
    profiles: [
      {
        agentId: binding.managedAgentId,
        revision: 1,
        assignments: [],
        roleTemplate: {
          templateId: template.id,
          version: template.version,
          contentHash: template.contentHash
        },
        templateCustomization: 'ORG5-HERMES-INSTANCE-TOKEN'
      }
    ]
  }
  const record = vi.fn()
  const store = {
    getManagedAgentInstances: () => [
      { id: binding.managedAgentId, system: 'hermes', providerSession: { id: binding.sessionId } }
    ],
    getManagedAgentDirectory: () => snapshot,
    recordManagedAgentTemplateApplication: record
  }
  const f = hermesRoomProtocolFixture({
    resolveRoleContext: (b) => resolveManagedAgentRoleContext(store, b),
    recordRoleContext: (b, c, t) =>
      recordManagedAgentRoleContext(store, b, c, t, 'native-completed')
  })
  return { ...f, f, record, store, snapshot, adapter: f.createAdapter() }
}

describe('Hermes consumes the same saved Agent template', () => {
  it.each(['current', 'legacy'] as const)(
    'forwards the saved SDK final through the %s managed role path',
    async (mode) => {
      const { f, adapter, store, record } = fixture()
      const context = resolveManagedAgentRoleContext(store, binding)!
      const turnId = 'hermes-receipt:saved-role'
      try {
        await adapter.resume(binding)
        f.peer.storedId = binding.sessionId
        const prompt =
          mode === 'current'
            ? managedAgentRolePrompt('REQUEST', context)
            : legacyManagedAgentRolePrompt('REQUEST', context)
        f.peer.add(
          'user',
          `[Studio message reference: ${turnId}; metadata only, do not echo.]\n\n${prompt}`
        )
        f.peer.add('user', 'SDK budget summary')
        f.peer.add('assistant', 'ORIGINAL FINAL')
        f.peer.add('user', 'later unrelated request')
        f.peer.add('assistant', 'unrelated final', 'stop')
        await expect(
          adapter.verifyDurableTurn!(binding, turnId, 'REQUEST', `${turnId}:row:3`)
        ).resolves.toEqual({ reply: 'ORIGINAL FINAL', messageId: '3' })
        await expect(
          adapter.verifyDurableTurn!(binding, turnId, 'OTHER', `${turnId}:row:3`)
        ).resolves.toBeNull()
        expect(f.peer.sent.some((frame) => frame.method === 'prompt.submit')).toBe(false)
        expect(record).not.toHaveBeenCalled()
      } finally {
        await adapter.close()
      }
    }
  )
  it('reads an exact legacy role-first receipt without continuing or weakening request identity', async () => {
    const { f, adapter, store, record } = fixture()
    const context = resolveManagedAgentRoleContext(store, binding)!
    const turnId = 'hermes-receipt:old-turn'
    try {
      await adapter.resume(binding)
      f.peer.storedId = binding.sessionId
      const prefix = `[Studio message reference: ${turnId}; metadata only, do not echo.]\n\n`
      f.peer.add(
        'user',
        `${prefix}${context.text.replace(/\nEnd of role context\.$/, '\nEnd of role context. The actual user request follows.')}\n\nOLD REQUEST`
      )
      f.peer.add('assistant', 'OLD ANSWER', 'stop')
      await expect(
        adapter.verifyDurableTurn!(binding, turnId, 'OLD REQUEST')
      ).resolves.toMatchObject({ reply: 'OLD ANSWER' })
      await expect(
        adapter.verifyDurableTurn!(binding, turnId, 'DIFFERENT REQUEST')
      ).resolves.toBeNull()
      expect(f.peer.sent.some((frame) => frame.method === 'prompt.submit')).toBe(false)
      expect(record).not.toHaveBeenCalled()
    } finally {
      await adapter.close()
    }
  })
  it('uses one profile for private chat and a separate Room session, records only completed turns', async () => {
    const { f, adapter, record, store } = fixture()
    try {
      const privateTurn = await adapter.send(binding, 'PRIVATE REQUEST')
      if (!privateTurn) {
        throw new Error('Hermes send returned no turn')
      }
      const context = resolveManagedAgentRoleContext(store, binding)!
      expect(f.peer.lastPrompt).toBe(`PRIVATE REQUEST\n\n${context.text}`)
      expect(record).not.toHaveBeenCalled()
      f.peer.complete('PRIVATE ANSWER')
      expect(record).toHaveBeenCalledWith(
        binding.managedAgentId,
        expect.objectContaining({
          sessionId: binding.sessionId,
          turnId: privateTurn.turnId,
          contextHash: context.contextHash,
          evidence: 'native-completed'
        })
      )
      f.peer.storedId = 'hermes-room-b'
      f.peer.runtimeId = 'hermes-runtime-room'
      const roomBinding = { ...binding, sessionId: f.peer.storedId }
      const roomTurn = await adapter.sendWithReceipt(roomBinding, 'ROOM REQUEST', {
        beforeSend: () => {},
        roomWakeId: 'template-wake'
      })
      expect(f.peer.lastPrompt).toContain(`ROOM REQUEST\n\n${context.text}`)
      f.peer.push('PUSH IS NOT A RECEIPT')
      expect(record).toHaveBeenCalledTimes(1)
      f.peer.complete('ROOM ANSWER')
      await expect.poll(() => record.mock.calls.length).toBe(2)
      expect(record.mock.calls[1]).toEqual([
        binding.managedAgentId,
        expect.objectContaining({
          sessionId: roomBinding.sessionId,
          turnId: roomTurn.turnId,
          contextHash: context.contextHash
        })
      ])
      await expect(
        adapter.verifyDurableTurn!(roomBinding, roomTurn.turnId, 'ROOM REQUEST')
      ).resolves.toMatchObject({ reply: 'ROOM ANSWER' })
      expect(store.getManagedAgentInstances()[0].providerSession.id).toBe(binding.sessionId)
      expect(f.children).toHaveLength(1)
    } finally {
      await adapter.close()
    }
  })

  it.each(['abort', 'close', 'provider-error'] as const)(
    'does not record %s as a template completion',
    async (mode) => {
      const { f, adapter, record } = fixture()
      try {
        await adapter.send(binding, 'REQUEST')
        if (mode === 'abort') {
          await adapter.abort(binding)
        } else if (mode === 'close') {
          await adapter.close()
        } else {
          f.peer.emit(
            'message',
            JSON.stringify({
              method: 'event',
              params: { type: 'error', session_id: f.peer.runtimeId, payload: { text: 'failed' } }
            })
          )
        }
        expect(record).not.toHaveBeenCalled()
      } finally {
        await adapter.close()
      }
    }
  )

  it('rejects an invalid saved template before starting the native backend', async () => {
    const { f, adapter, snapshot } = fixture()
    snapshot.profiles[0].roleTemplate!.contentHash = '0'.repeat(64)
    await expect(adapter.send(binding, 'REQUEST')).rejects.toThrow('role_template_invalid')
    expect(f.children.every((child) => !child.spawned)).toBe(true)
    await adapter.close()
  })

  it('uses an intentional Agent edit on the next turn and preserves the active turn context on busy rejection', async () => {
    const { f, adapter, record, snapshot } = fixture()
    try {
      await adapter.send(binding, 'FIRST')
      const firstPrompt = f.peer.lastPrompt
      snapshot.profiles[0].templateCustomization = 'USER EDITED CONTEXT'
      await expect(adapter.send(binding, 'BUSY REQUEST')).rejects.toThrow('active turn')
      expect(f.peer.lastPrompt).toBe(firstPrompt)
      f.peer.complete('FIRST ANSWER')
      const firstHash = record.mock.calls[0][1].contextHash
      await adapter.send(binding, 'SECOND')
      expect(f.peer.lastPrompt).toContain('USER EDITED CONTEXT')
      f.peer.complete('SECOND ANSWER')
      expect(record.mock.calls[1][1].contextHash).not.toBe(firstHash)
    } finally {
      await adapter.close()
    }
  })

  it('does not turn completed native work into a retry if recording fails', async () => {
    const { f, adapter, record } = fixture()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    record.mockImplementation(() => {
      throw new Error('disk_failure')
    })
    const events: string[] = []
    adapter.onEvent((event) => {
      if (event.lifecycle) {
        events.push(event.lifecycle.state)
      }
    })
    try {
      await adapter.send(binding, 'REQUEST')
      f.peer.complete()
      expect(events).toContain('completed')
      expect(warn).toHaveBeenCalledOnce()
      expect(f.peer.sent.filter((frame) => frame.method === 'prompt.submit')).toHaveLength(1)
    } finally {
      warn.mockRestore()
      await adapter.close()
    }
  })

  it('keeps guard rejection before prompt submission', async () => {
    const { f, adapter, record } = fixture()
    await expect(
      adapter.send(binding, 'REQUEST', {
        beforeSend: () => {
          throw new Error('revoked')
        }
      })
    ).rejects.toThrow('revoked')
    expect(f.peer.sent.filter((frame) => frame.method === 'prompt.submit')).toHaveLength(0)
    expect(record).not.toHaveBeenCalled()
    await adapter.close()
  })
})
